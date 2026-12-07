// @ts-check

/**
 * Encode string as HTML.
 *
 * `<`, `>`, `"` and `'` are always encoded — even when immediately
 * followed by `#`. `&` is encoded unless it already begins a well-formed
 * numeric character reference (`&#123;` or `&#x1f;`), so pre-encoded
 * entities pass through unchanged instead of being double-encoded.
 *
 * @see https://stackoverflow.com/a/48073476/10629172
 *
 * @param {string} str String to encode.
 * @returns {string} Encoded string.
 */
const encodeHTML = (str) => {
  return str
    .replace(/[\u00A0-\u9999<>"']|&(?!(?:#\d+;|#x[0-9a-f]+;))/gim, (i) => {
      return "&#" + i.charCodeAt(0) + ";";
    })
    .replace(/\u0008/gim, "");
};

export { encodeHTML };
