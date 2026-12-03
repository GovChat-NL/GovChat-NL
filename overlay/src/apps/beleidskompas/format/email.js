// E-mail addresses in a text on the Beleidskompas screen.

/** The first e-mail address in a text, or "" when it holds none. */
export function emailIn(text) {
  return (/[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(String(text || "")) || [""])[0];
}
