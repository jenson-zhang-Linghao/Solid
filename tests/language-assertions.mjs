import assert from 'node:assert/strict'

export async function assertEnglish(root, section) {
  await root.waitFor()
  const untranslated = await root.evaluate((element) => {
    const han = /\p{Script=Han}/u
    const matches = new Set()
    const inspect = (value) => {
      const text = value?.trim()
      if (text && han.test(text) && text !== '简体中文') matches.add(text)
    }
    for (const line of element.innerText.split('\n')) inspect(line)
    for (const label of element.querySelectorAll('[aria-label], [title], [placeholder], option, optgroup, svg text')) {
      const owner = label.closest('select') ?? label
      if (!owner.getClientRects().length || getComputedStyle(owner).visibility === 'hidden') continue
      for (const prop of ['aria-label', 'title', 'placeholder', 'label']) inspect(label.getAttribute(prop))
      if (label.matches('option, svg text')) inspect(label.textContent)
    }
    return [...matches]
  })
  assert.deepEqual(untranslated, [], `Untranslated visible text in ${section}`)
}
