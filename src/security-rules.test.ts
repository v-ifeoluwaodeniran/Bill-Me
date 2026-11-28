import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

describe('unsafe API build enforcement', () => {
  it('rejects HTML injection, dynamic evaluation and string-valued timers', async () => {
    const eslint = new ESLint()
    for (const code of [
      'document.body.innerHTML = "text"',
      'document.body["innerHTML"] = "text"',
      'const element = <div dangerouslySetInnerHTML={{ __html: "text" }} />',
      'eval("1 + 1")',
      'new Function("return 1")',
      'setTimeout("run()", 10)',
      'const callback = "run()"; window.setTimeout(callback, 10)',
    ]) {
      const result = await eslint.lintText(code, { filePath: 'src/safety-example.tsx' })
      expect(result[0]?.messages.some(message =>
        ['no-restricted-syntax', 'no-eval', 'no-implied-eval', 'no-new-func'].includes(message.ruleId ?? ''),
      )).toBe(true)
    }
  })
})
