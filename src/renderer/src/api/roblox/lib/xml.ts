export async function parseStringPromise(
  text: string,
  options?: {
    attrkey?: string;
  },
): Promise<any> {
  if (text.length > 32 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error(
      "XML document is too large or contains unsupported declarations",
    );
  let tokens = 0;
  for (const character of text)
    if (character === "<" && ++tokens > 200000)
      throw new Error("XML contains too many nodes");
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.querySelector("parsererror"))
    throw new Error("The asset contains invalid XML");
  const attrkey = options?.attrkey ?? "$";
  let nodes = 0;
  function convert(element: Element, depth = 0): unknown {
    if (depth > 128 || ++nodes > 100000)
      throw new Error("XML exceeds safe structural limits");
    const output: Record<string, any> = Object.create(null);
    if (element.attributes.length)
      output[attrkey] = Object.fromEntries(
        Array.from(element.attributes, (attribute) => [
          attribute.name,
          attribute.value,
        ]),
      );
    for (const child of Array.from(element.children)) {
      const values = output[child.tagName] ?? [];
      values.push(convert(child, depth + 1));
      output[child.tagName] = values;
    }
    const text = Array.from(element.childNodes)
      .filter(
        (child) =>
          child.nodeType === Node.TEXT_NODE ||
          child.nodeType === Node.CDATA_SECTION_NODE,
      )
      .map((child) => child.textContent ?? "")
      .join("");
    if (!element.children.length && !element.attributes.length) return text;
    if (text.trim() || (!element.children.length && text)) output._ = text;
    return output;
  }
  return {
    [document.documentElement.tagName]: convert(document.documentElement),
  };
}
export class Builder {
  constructor(_options?: unknown) {}
  buildObject(value: Record<string, unknown>): string {
    const rootName = Object.keys(value)[0];
    if (!rootName) throw new Error("XML has no root element");
    const document = documentImplementation().createDocument(null, rootName);
    let nodes = 0;
    function fill(element: Element, value: any, depth = 0): void {
      if (depth > 128 || ++nodes > 100000)
        throw new Error("XML exceeds safe structural limits");
      if (value === null || value === undefined) return;
      if (typeof value !== "object") {
        element.textContent = String(value);
        return;
      }
      for (const [key, item] of Object.entries(value)) {
        if (key === "$") {
          for (const [name, attribute] of Object.entries(
            item as Record<string, unknown>,
          ))
            element.setAttribute(name, String(attribute));
        } else if (key === "_")
          element.appendChild(document.createTextNode(String(item)));
        else
          for (const child of Array.isArray(item) ? item : [item]) {
            const node = document.createElement(key);
            fill(node, child, depth + 1);
            element.appendChild(node);
          }
      }
    }
    fill(document.documentElement, value[rootName]);
    return new XMLSerializer().serializeToString(document);
  }
}
function documentImplementation(): DOMImplementation {
  return globalThis.document.implementation;
}
