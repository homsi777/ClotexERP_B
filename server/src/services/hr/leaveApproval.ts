/**
 * شرط اعتماد الإجازة: موافقة المدير المباشر قبل موعدها بيوم على الأقل (دالة صِرفة).
 * تسري على السنوية «س» وبإذن «ج» والزواج «ز». المرضية «م» والعارضة «ع» بطبيعتهما غير مخطَّط لهما فلا تُشترط لهما
 * موافقة مسبقة. من دون إجازة معتمدة يُسجَّل اليوم غياباً بدون إذن «غ».
 */
export const LEAVE_REQUIRING_APPROVAL = ['ANNUAL', 'PERMITTED_ABSENCE', 'MARRIAGE'] as const;

export function leaveNeedsApproval(statusCode: string | null | undefined): boolean {
  return !!statusCode && (LEAVE_REQUIRING_APPROVAL as readonly string[]).includes(statusCode);
}

/** يرجع رسالة الرفض أو null إن كانت الموافقة سليمة. */
export function validateLeaveApproval(input: { statusCode: string | null; date: string; approvedBy?: string | null; approvedOn?: string | null }): string | null {
  if (!leaveNeedsApproval(input.statusCode)) return null;
  if (!input.approvedBy?.trim()) return 'هذه الإجازة تتطلب اسم المدير المباشر الذي وافق عليها';
  const on = input.approvedOn?.slice(0, 10);
  if (!on || !/^\d{4}-\d{2}-\d{2}$/.test(on)) return 'هذه الإجازة تتطلب تاريخ موافقة المدير المباشر';
  const latest = new Date(Date.parse(`${input.date.slice(0, 10)}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  if (on > latest) return 'موافقة المدير يجب أن تسبق موعد الإجازة بيوم على الأقل؛ وإلا يُسجَّل اليوم غياباً بدون إذن «غ»';
  return null;
}
