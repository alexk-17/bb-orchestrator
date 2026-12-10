// The only place an answer button's key attributes are written: the key layer (key-layer.ts) reads these and nothing else.

/** An answer button: its option, its number for the 1–4 keys, whether it can be pressed yet, and its words for "Picked …". */
export const optionData = (option: string, number: number, armed: boolean, label: string) => ({
  "data-option": option,
  "data-option-number": number,
  "data-armed": armed ? "true" : "false",
  "data-option-label": label,
});

/** A row J/K select. `card`: the card its answer buttons answer; without one, a number key picks nothing in it. */
export const keyRowData = (id: string, card: string | null | undefined) => ({
  "data-key-row": id,
  "data-key-card": card ?? undefined,
});
