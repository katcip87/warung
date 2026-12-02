# Panduan Impor Katalog Admin

Halaman admin berada di `admin-katalog.html`. File CSV yang diimpor hanya dapat ditulis oleh Cloud Function, dan Cloud Function hanya menerima akun dengan email terverifikasi yang sama dengan email admin yang ditetapkan saat deployment.

## Persiapan satu kali

1. Pastikan akun admin sudah terdaftar di aplikasi dan emailnya sudah diverifikasi.
2. Pasang Node.js 20 dan Firebase CLI pada komputer yang mengelola proyek.
3. Hubungkan proyek Firebase `catatan-toko-99d38` dengan paket **Blaze** (billing). Cloud Functions memerlukannya. Ini terpisah dari langganan Pro aplikasi; penggunaan layanan Google Cloud dapat menimbulkan biaya sesuai pemakaian.
4. Buka PowerShell pada folder proyek, lalu jalankan:

   ```powershell
   npm install -g firebase-tools
   firebase login
   Set-Location "D:\belajar html\toko husna ceria\functions"
   npm install
   Set-Location "D:\belajar html\toko husna ceria"
   firebase deploy --only functions:importCatalog --project catatan-toko-99d38
   ```

5. Saat deployment meminta nilai `ADMIN_EMAIL`, masukkan email admin yang telah diverifikasi. Jangan gunakan email pelanggan.
6. Unggah `admin-katalog.html` ke lokasi hosting yang sama dengan aplikasi. Buka alamat halaman tersebut untuk masuk dan mengimpor. Halaman admin terpisah dari menu aplikasi.

Email admin disimpan sebagai konfigurasi fungsi dan diperiksa di server. Jangan mengubah keamanan dengan memberi halaman browser izin menulis langsung ke katalog akun lain. Deployment Cloud Functions dan pengaturan billing hanya dilakukan oleh pemilik proyek Firebase.

## Menyiapkan file CSV

Unduh template dari halaman admin. Header kolom yang didukung:

```csv
namaBarang,satuan,hargaSatuan,barcode
Beras Ramos 5kg,sak,74000,8991234567890
Minyak Goreng 1L,botol,18000,
```

`namaBarang`, `satuan`, dan `hargaSatuan` wajib; `barcode` opsional. Simpan sebagai CSV UTF-8. Isi harga dengan angka tanpa pemisah ribuan, misalnya `15000`. Maksimal 3.000 barang per impor dan ukuran file maksimal 5 MB.

## Impor ke akun toko

Masuk menggunakan akun admin, salin ID akun toko dari pesan WhatsApp pelanggan, pilih CSV, periksa pratinjau, lalu pilih **Impor katalog ke akun ini**. Barang dengan barcode yang sama akan diperbarui; barang tanpa barcode dicocokkan berdasarkan nama dan satuan. Barang lain ditambahkan dan barang yang tidak ada di file tidak dihapus. Minta pemilik toko memuat ulang aplikasinya agar katalog terbaru terlihat.
