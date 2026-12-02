import React from 'react';
import { MessageCircle } from 'lucide-react';
import { loadDefaultCountryCode, saveDefaultCountryCode, whatsAppUrl } from '../../lib/customers/customerRegisterPrint';

/**
 * يفتح محادثة واتساب مع الرقم المخزَّن بالصيغة الدولية الصحيحة (wa.me) — لا يرسل أي رسالة تلقائياً.
 * إن تعذّر استنتاج دولة رقم محلي يسأل مرة واحدة عن رمز الدولة ويحفظه.
 */
export const WhatsAppButton: React.FC<{ phone: string | null | undefined; compact?: boolean; className?: string }> = ({ phone, compact, className }) => {
  const has = Boolean(String(phone ?? '').trim());
  const open = (e: React.MouseEvent) => {
    e.stopPropagation();
    let url = whatsAppUrl(phone, loadDefaultCountryCode());
    if (!url) {
      const cc = window.prompt('رقم محلي: اكتب رمز الدولة الافتراضي (مثال: 20 لمصر، 90 لتركيا، 963 لسوريا)');
      if (!cc || !/\d/.test(cc)) return;
      saveDefaultCountryCode(cc);
      url = whatsAppUrl(phone, loadDefaultCountryCode());
      if (!url) { window.alert('تعذّر تكوين رقم دولي صالح من هذا الرقم'); return; }
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };
  return (
    <button
      type="button"
      onClick={open}
      disabled={!has}
      data-testid="customer-whatsapp"
      title={has ? 'فتح محادثة واتساب (بدون إرسال تلقائي)' : 'لا يوجد رقم هاتف'}
      className={`inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-40 ${compact ? 'p-1.5' : 'px-2.5 py-1.5 text-xs font-bold'} ${className ?? ''}`}
    >
      <MessageCircle className="h-4 w-4" />
      {!compact && <span>واتساب</span>}
    </button>
  );
};
