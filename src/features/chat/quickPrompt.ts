// Only replace a prefix we inserted. The user's text stays intact, even if selected.
export function quickPromptEdit(draft: string, previous: string, prompt: string) {
  const end = previous && draft.startsWith(previous) ? previous.length : 0;
  const suffix = draft.slice(end);
  const prefix = suffix && !/\s$/.test(prompt) && !/^\s/.test(suffix) ? prompt + "\n\n" : prompt;
  return { end, prefix, value: prefix + suffix };
}
