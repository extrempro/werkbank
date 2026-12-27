/** Hinweis vor dem Umbenennen einer Rolle, für „Rack-Modelle“ und die Stammdaten */
export const renameNote = (used: number) =>
  `${
    used === 0
      ? "Kein Gerät hat diese Rolle."
      : `Der neue Name gilt auch für ${used === 1 ? "das Gerät" : `die ${used} Geräte`} mit dieser Rolle, in allen Bereichen.`
  } NetBox kennt nur den alten Namen: Heißt die Rolle dort weiter so, kommen Geräte von dort ohne Rolle.`;
