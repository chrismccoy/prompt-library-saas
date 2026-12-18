const varParser = require("../utils/VariableParser");
const logger = require("../utils/logger");

class ExporterService {
  toValueMap(variables) {
    const values = new Map();
    if (!variables) {
      return values;
    }

    let list = variables;
    if (typeof variables === "string") {
      try {
        list = JSON.parse(variables);
      } catch (err) {
        logger.warn({ err }, "EXPORT_VARIABLES_INVALID_JSON");
        return values;
      }
    }

    if (!Array.isArray(list)) {
      logger.warn("EXPORT_VARIABLES_NOT_ARRAY");
      return values;
    }

    for (const v of list) {
      if (
        !v ||
        typeof v.label !== "string" ||
        v.value === undefined ||
        v.value === null
      ) {
        continue;
      }
      const text = String(v.value).trim();
      if (text !== "") {
        values.set(v.label.trim().toLowerCase(), text);
      }
    }
    return values;
  }

  generateTextBuffer(prompt, variables = null) {
    let content = String(prompt.content ?? "").trim();
    const values = this.toValueMap(variables);

    if (values.size > 0) {
      const pattern = new RegExp(varParser.PLACEHOLDER_PATTERN.source, "g");
      content = content.replace(pattern, (match, mustache, bracket) => {
        const label = varParser.labelOf(mustache ?? bracket).toLowerCase();
        return values.has(label) ? values.get(label) : match;
      });
    }

    return Buffer.from(content, "utf-8");
  }
}

module.exports = new ExporterService();
