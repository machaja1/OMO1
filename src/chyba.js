/** Chyba, jejíž text se smí ukázat uživateli. */
export class Chyba extends Error {
  constructor(status, text) { super(text); this.status = status; }
}
