/**
 * 计算可输入下拉框展示的候选项：
 * - 仅在用户主动输入过滤（filtering=true）且输入非空时按子串筛选；
 * - 刚点击/聚焦打开时显示全部去重后的选项，避免选完一次后再次打开被当前值锁死。
 */
export function filterComboOptions(
  options: string[],
  value: string,
  filtering: boolean,
): string[] {
  const unique: string[] = []
  for (const item of options) {
    if (item && !unique.includes(item)) unique.push(item)
  }
  const q = value.trim().toLowerCase()
  if (!filtering || !q) return unique
  return unique.filter((opt) => opt.toLowerCase().includes(q))
}
