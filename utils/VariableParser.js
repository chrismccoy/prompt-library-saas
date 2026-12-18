const PLACEHOLDER_PATTERN = /{{([^{}]+)}}|\[([^[\]\n]+)\](?!\()/g;

const RANGE_PATTERN = /^\s*(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\s*$/;

class VariableParser {
  labelOf(body) {
    return body.split(":")[0].trim();
  }

  parse(content) {
    if (!content) return [];

    const byLabel = new Map();
    for (const match of String(content).matchAll(
      new RegExp(PLACEHOLDER_PATTERN.source, "g"),
    )) {
      const parts = (match[1] ?? match[2]).split(":");
      const label = parts[0].trim();
      if (!label || byLabel.has(label)) {
        continue;
      }
      const type = parts[1] ? parts[1].trim().toLowerCase() : "text";
      const optionsRaw = parts.slice(2).join(":").trim();

      let options = {};
      if (type === "select") {
        options = {
          list: optionsRaw
            .split(",")
            .map((o) => o.trim())
            .filter(Boolean),
        };
      } else if (type === "number") {
        const range = RANGE_PATTERN.exec(optionsRaw);
        options = range
          ? { min: Number(range[1]), max: Number(range[2]) }
          : { min: 0, max: 100 };
      }

      byLabel.set(label, {
        original: match[0],
        label,
        type,
        options,
        value: type === "toggle" ? false : type === "number" ? options.min : "",
      });
    }

    return [...byLabel.values()];
  }
}

const parser = new VariableParser();
parser.PLACEHOLDER_PATTERN = PLACEHOLDER_PATTERN;

module.exports = parser;
