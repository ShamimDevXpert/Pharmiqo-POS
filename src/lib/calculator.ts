/**
 * The header calculator: + − × ÷, brackets, decimals and a trailing % (12% = 0.12).
 * A small parser, never `eval`. Returns null for anything that is not a finished calculation.
 */
export function calculate(input: string): number | null {
  const s = input
    .replace(/[\s,৳]/g, "")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-");
  if (!s || s.length > 200) return null;
  let i = 0;
  const fail = (): never => {
    throw new SyntaxError("not a calculation");
  };

  function sum(): number {
    let v = product();
    while (s[i] === "+" || s[i] === "-") {
      const op = s[i++];
      const r = product();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  function product(): number {
    let v = value();
    while (s[i] === "*" || s[i] === "/") {
      const op = s[i++];
      const r = value();
      if (op === "/" && r === 0) fail();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }
  function value(): number {
    if (s[i] === "-") {
      i++;
      return -value();
    }
    let v: number;
    if (s[i] === "(") {
      i++;
      v = sum();
      if (s[i++] !== ")") fail();
    } else {
      const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
      if (!m) return fail();
      i += m[0].length;
      v = Number(m[0]);
    }
    while (s[i] === "%") {
      i++;
      v /= 100;
    }
    return v;
  }

  try {
    const v = sum();
    if (i !== s.length || !Number.isFinite(v)) return null;
    // 0.1 + 0.2 shows 0.3: binary noise is cut off after 10 decimals.
    return Number(v.toFixed(10)) + 0;
  } catch {
    return null;
  }
}
