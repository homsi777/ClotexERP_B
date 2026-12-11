import i18n from '../../i18n/config';

/** ترجمة تركية خفيفة لنصوص شاشات متابعة الطلبيات (الباقي يبقى عربياً إلى أن يُنقل لملفات اللغة). */
const TR: Record<string, string> = {
  // مراحل وأولويات
  'غير محدد': 'Belirsiz', 'بانتظار النسيج': 'Dokuma bekliyor', 'قيد النسيج': 'Dokumada', 'بانتظار التجهيز': 'Terbiye bekliyor',
  'قيد التجهيز': 'Terbiyede', 'قيد الفحص': 'Kontrolde', 'جاهز بالمخزون': 'Stokta hazır',
  'منخفضة': 'Düşük', 'عادية': 'Normal', 'مرتفعة': 'Yüksek', 'عاجلة': 'Acil',
  // مؤشرات
  'كل البنود المفتوحة': 'Tüm açık kalemler', 'تحتاج تصنيعاً': 'Üretim gerekli', 'بانتظار الحجز': 'Rezervasyon bekliyor', 'جاهزة جزئياً': 'Kısmen hazır', 'متأخرة': 'Geciken',
  // أعمدة
  'الطلبية': 'Sipariş', 'العميل': 'Müşteri', 'الخامة': 'Kumaş', 'الدسان': 'Desen', 'اللون': 'Renk', 'المطلوب': 'İstenen', 'من المخزون': 'Stoktan', 'للتصنيع': 'Üretime',
  'غير موزّع': 'Dağıtılmamış', 'المحجوز': 'Rezerve', 'المسلّم*': 'Teslim*', 'المتبقي للتسليم': 'Teslim kalan', 'المتبقي للتأمين': 'Tedarik kalan', 'المرحلة': 'Aşama',
  'الأولوية': 'Öncelik', 'موعد التسليم': 'Teslim tarihi', 'الجاهزية المتوقعة': 'Tahmini hazır', 'المسؤول': 'Sorumlu',
  // واجهة
  'متابعة الطلبيات': 'Sipariş takibi', 'متابعة المرش': 'Takipçi kuyruğu', 'وصول البضاعة': 'Mal girişi', 'التقارير': 'Raporlar',
  'الأعمدة': 'Sütunlar', 'استعادة الافتراضي': 'Varsayılana dön', 'أعمدة الجدول (يُحفظ لحسابك)': 'Tablo sütunları (hesabınıza kaydedilir)',
  'تصدير / طباعة': 'Dışa aktar / yazdır', 'طباعة': 'Yazdır', 'بريد': 'E-posta', 'واتساب': 'WhatsApp', 'نسخ نص الحالة': 'Durum metnini kopyala',
  'تأكيد طلبية': 'Sipariş onayı', 'تقرير حالة الطلبيات': 'Sipariş durum raporu',
  'جارٍ التحميل…': 'Yükleniyor…', 'لا توجد بنود مطابقة': 'Eşleşen kalem yok', 'لا توجد تعديلات مسجّلة': 'Kayıtlı değişiklik yok',
  'كل المراحل': 'Tüm aşamalar', 'كل الأولويات': 'Tüm öncelikler', 'عميل، طلبية، خامة، كود، لون، باركود…': 'Müşteri, sipariş, kumaş, kod, renk, barkod…',
  'حفظ': 'Kaydet', 'إلغاء': 'İptal', 'ملاحظة': 'Not', 'سجل التعديلات': 'Değişiklik geçmişi', 'فتح الطلبية': 'Siparişi aç', 'تعديل المتابعة': 'Takibi düzenle',
  'طلب حجز للمخزن': 'Depodan rezervasyon iste', 'طلب عينة تجريبية قبل التصنيع': 'Üretim öncesi deneme numunesi iste', 'ربط أتواب خام للمتابعة (اختياري)': 'Takip için ham top bağla (isteğe bağlı)',
  'المرحلة (يدوية)': 'Aşama (manuel)', 'سبب تعديل الموعد (إلزامي)': 'Tarih değişikliği nedeni (zorunlu)', 'إغلاق المتبقي بسبب': 'Kalanı nedenle kapat',
  'قد تتأخر': 'Gecikebilir', 'استيراد من Excel': 'Excel\'den içe aktar',
  'قبول المراجعة': 'İncelemeyi kabul et', 'تعليق': 'Beklemeye al', 'استئناف': 'Devam et', 'إغلاق باتفاق': 'Anlaşmayla kapat', 'نمط التسليم': 'Teslimat tipi', 'السماحية': 'Tolerans',
  'حجز الأتواب': 'Topları rezerve et', 'رفض': 'Reddet', 'المقترح': 'Önerilen', 'تم الحجز': 'Rezerve edildi',
  'لا توجد بضاعة جاهزة مطابقة لبنود تحتاج تأميناً': 'Tedarik gereken kalemlere uyan hazır mal yok',
  'مسح الفلاتر': 'Filtreleri temizle', 'الكل': 'Tümü',
};
export const isTr = () => (i18n.language ?? '').startsWith('tr');
export const tx = (ar: string): string => (isTr() ? (TR[ar] ?? ar) : ar);
