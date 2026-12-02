"use strict";

const { createHash } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { defineString } = require("firebase-functions/params");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");

initializeApp();
setGlobalOptions({ region: "asia-southeast2" });

const adminEmailParameter = defineString("ADMIN_EMAIL", {
  description: "Email terverifikasi yang boleh menggunakan form impor katalog"
});
const MAX_ITEMS_PER_REQUEST = 3000;
const MAX_BATCH_SIZE = 450;

function normalizeText(value) {
  return String(value || "").trim().toLocaleLowerCase("id-ID");
}

function nameUnitKey(item) {
  return `${normalizeText(item.namaBarang)}\u0000${normalizeText(item.satuan)}`;
}

function stableDocumentId(item) {
  const identity = item.barcode
    ? `barcode:${item.barcode.toLocaleUpperCase("id-ID")}`
    : `name:${nameUnitKey(item)}`;
  const digest = createHash("sha256").update(identity).digest("hex").slice(0, 40);
  return `admin-${digest}`;
}

function validateItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_ITEMS_PER_REQUEST) {
    throw new HttpsError(
      "invalid-argument",
      `Impor harus berisi 1 sampai ${MAX_ITEMS_PER_REQUEST} barang.`
    );
  }

  const seen = new Set();
  return rawItems.map((rawItem, index) => {
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      throw new HttpsError("invalid-argument", `Data barang pada baris ${index + 2} tidak valid.`);
    }

    const namaBarang = typeof rawItem.namaBarang === "string" ? rawItem.namaBarang.trim() : "";
    const satuan = typeof rawItem.satuan === "string" ? rawItem.satuan.trim() : "";
    const barcode = typeof rawItem.barcode === "string" ? rawItem.barcode.trim() : "";
    const hargaSatuan = rawItem.hargaSatuan;

    if (!namaBarang || namaBarang.length > 160) {
      throw new HttpsError("invalid-argument", `Nama barang pada baris ${index + 2} wajib diisi (maksimal 160 karakter).`);
    }
    if (!satuan || satuan.length > 40) {
      throw new HttpsError("invalid-argument", `Satuan pada baris ${index + 2} wajib diisi (maksimal 40 karakter).`);
    }
    if (barcode.length > 80) {
      throw new HttpsError("invalid-argument", `Barcode pada baris ${index + 2} maksimal 80 karakter.`);
    }
    if (typeof hargaSatuan !== "number" || !Number.isFinite(hargaSatuan) || hargaSatuan < 0 || hargaSatuan > Number.MAX_SAFE_INTEGER) {
      throw new HttpsError("invalid-argument", `Harga pada baris ${index + 2} harus berupa angka yang valid.`);
    }

    const item = { namaBarang, satuan, barcode, hargaSatuan };
    const duplicateKey = barcode
      ? `barcode:${barcode.toLocaleUpperCase("id-ID")}`
      : `name:${nameUnitKey(item)}`;
    if (seen.has(duplicateKey)) {
      throw new HttpsError("invalid-argument", `Ada barang ganda pada file (baris ${index + 2}).`);
    }
    seen.add(duplicateKey);
    return item;
  });
}

exports.importCatalog = onCall(
  { timeoutSeconds: 120, memory: "512MiB", maxInstances: 2 },
  async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
      throw new HttpsError("unauthenticated", "Masuk dengan akun yang emailnya sudah diverifikasi.");
    }

    const configuredAdminEmail = adminEmailParameter.value().trim().toLocaleLowerCase("id-ID");
    const signedInEmail = String(request.auth.token.email || "").trim().toLocaleLowerCase("id-ID");
    if (!configuredAdminEmail || signedInEmail !== configuredAdminEmail) {
      throw new HttpsError("permission-denied", "Akun ini tidak memiliki akses admin katalog.");
    }

    const targetUid = typeof request.data?.targetUid === "string"
      ? request.data.targetUid.trim()
      : "";
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(targetUid)) {
      throw new HttpsError("invalid-argument", "ID akun toko tidak valid.");
    }

    const items = validateItems(request.data?.items);
    const db = getFirestore();
    const userRef = db.collection("users").doc(targetUid);
    const userSnapshot = await userRef.get();
    if (!userSnapshot.exists) {
      throw new HttpsError("not-found", "Akun toko dengan ID tersebut tidak ditemukan.");
    }

    const catalogRef = userRef.collection("catalog");
    const existingSnapshot = await catalogRef.get();
    const byBarcode = new Map();
    const byNameUnit = new Map();

    existingSnapshot.docs.forEach((snapshot) => {
      const existing = snapshot.data();
      const barcode = String(existing.barcode || "").trim().toLocaleUpperCase("id-ID");
      const nameKey = nameUnitKey(existing);
      if (barcode && !byBarcode.has(barcode)) byBarcode.set(barcode, snapshot);
      if (!byNameUnit.has(nameKey)) byNameUnit.set(nameKey, snapshot);
    });

    const writes = [];
    const usedDocumentIds = new Set();
    let updatedCount = 0;
    let addedCount = 0;

    items.forEach((item) => {
      const barcodeKey = item.barcode.toLocaleUpperCase("id-ID");
      const existing = item.barcode ? byBarcode.get(barcodeKey) : byNameUnit.get(nameUnitKey(item));
      const documentId = existing ? existing.id : stableDocumentId(item);
      if (usedDocumentIds.has(documentId)) {
        throw new HttpsError("invalid-argument", "Beberapa baris mengarah ke barang yang sama. Periksa barcode, nama, dan satuan.");
      }
      usedDocumentIds.add(documentId);

      const savedItem = {
        uid: existing ? String(existing.data().uid || existing.id) : documentId,
        namaBarang: item.namaBarang,
        barcode: item.barcode || (existing ? String(existing.data().barcode || "") : ""),
        satuan: item.satuan,
        hargaSatuan: item.hargaSatuan
      };
      writes.push({
        ref: existing ? existing.ref : catalogRef.doc(documentId),
        data: savedItem
      });

      if (existing) {
        updatedCount += 1;
      } else {
        addedCount += 1;
      }

      const savedSnapshot = existing || { id: documentId, data: () => savedItem };
      if (item.barcode) byBarcode.set(barcodeKey, savedSnapshot);
      byNameUnit.set(nameUnitKey(item), savedSnapshot);
    });

    let writtenCount = 0;
    for (let offset = 0; offset < writes.length; offset += MAX_BATCH_SIZE) {
      const batch = db.batch();
      writes.slice(offset, offset + MAX_BATCH_SIZE).forEach(({ ref, data }) => batch.set(ref, data));
      try {
        await batch.commit();
        writtenCount += Math.min(MAX_BATCH_SIZE, writes.length - offset);
      } catch (error) {
        console.error("Impor katalog berhenti saat menyimpan batch.", error);
        throw new HttpsError(
          "internal",
          `Impor berhenti setelah ${writtenCount} dari ${writes.length} barang tersimpan. Periksa katalog sebelum mengulangi impor.`
        );
      }
    }

    return { addedCount, updatedCount, totalCount: writtenCount };
  }
);
