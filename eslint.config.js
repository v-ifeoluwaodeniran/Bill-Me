import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{js,ts,tsx}'],
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-console': 'error',
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[property.name='innerHTML']", message: 'HTML injection APIs are forbidden.' },
        { selector: "MemberExpression[computed=true][property.value='innerHTML']", message: 'HTML injection APIs are forbidden.' },
        { selector: "MemberExpression[property.name='outerHTML']", message: 'HTML injection APIs are forbidden.' },
        { selector: "MemberExpression[property.name='insertAdjacentHTML']", message: 'HTML injection APIs are forbidden.' },
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'HTML injection APIs are forbidden.' },
        { selector: "Property[key.name='dangerouslySetInnerHTML']", message: 'HTML injection APIs are forbidden.' },
        { selector: "CallExpression[callee.name=/^(setTimeout|setInterval)$/][arguments.0.type!='ArrowFunctionExpression'][arguments.0.type!='FunctionExpression']", message: 'Timers require function expressions, never strings or untyped references.' },
        { selector: "CallExpression[callee.property.name=/^(setTimeout|setInterval)$/][arguments.0.type!='ArrowFunctionExpression'][arguments.0.type!='FunctionExpression']", message: 'Timers require function expressions, never strings or untyped references.' },
      ],
    },
  },
)
