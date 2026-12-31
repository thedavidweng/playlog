export interface PiiViolation {
  file: string
  rule: string
  snippet: string
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
const MASKED_EMAIL_RE = /[a-zA-Z0-9]\*{2,}[a-zA-Z0-9]?@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
const ORDER_ID_RE =
  /(?:订单|訂單|\border(?:\s*(?:id|no\.?|number|#))?)(?:\s*[:：#]\s*|\s+)(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{4,}/gi
const FAMILY_SHARE_PRIVATE_RE = /(?:共享者\s*[^，。,;；\n]+|家庭共享「[^」]+」)/g
const USER_PATH_RE = /(?:\/Users|\/home)\/[a-zA-Z0-9._-]+\//g

const CHECKS: Array<{ rule: string; re: RegExp }> = [
  { rule: 'email', re: EMAIL_RE },
  { rule: 'masked-email', re: MASKED_EMAIL_RE },
  { rule: 'order-id', re: ORDER_ID_RE },
  { rule: 'family-share-private', re: FAMILY_SHARE_PRIVATE_RE },
  { rule: 'local-user-path', re: USER_PATH_RE },
]

export function scanTextForPii(file: string, text: string): PiiViolation[] {
  const violations: PiiViolation[] = []
  for (const { rule, re } of CHECKS) {
    re.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      violations.push({ file, rule, snippet: match[0] })
      if (violations.length >= 50) {
        return violations
      }
    }
  }
  return violations
}

export function scrubNote(raw: string): string {
  return raw
    .replace(MASKED_EMAIL_RE, '')
    .replace(EMAIL_RE, '')
    .replace(ORDER_ID_RE, '')
    .replace(FAMILY_SHARE_PRIVATE_RE, 'Steam Family')
    .replace(/，\s*，/g, '，')
    .replace(/\s+/g, ' ')
    .trim()
}
