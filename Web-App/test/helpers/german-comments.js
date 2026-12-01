'use strict';
/**
 * Comment lines written as German sentences. Single German words slip into English comments as
 * quoted UI text or stored names; three different German function words on one line are a sentence.
 */

const FUNCTION_WORDS =
  /(?<![\w-])(der|die|das|und|nicht|wird|ist|kein|keine|ohne|mit|nach|fehlt|steht|sind|statt|muss|darf|wurde|noch|auch|einer|eine|ein|für|über|wenn|oder|beim|zum|zur|vom|im|dem|den|des|sich|soll|kann|alle|bei|aus|hat|sein|einen|auf|wie|nur|schon|dann|sonst|weil|damit|denn|jede|jeder)(?![\w-])/gi;
const QUOTED = /„[^“\n]*“|“[^”\n]*”|«[^»\n]*»|'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g;

/** @param {string} source @returns {string[]} the German comment lines, trimmed */
function germanCommentLines(source) {
  const out = [];
  for (const m of source.matchAll(/\/\*[\s\S]*?\*\/|(?<![:'"\\])\/\/[^\n]*/g))
    for (const line of m[0].split('\n')) {
      const words = line.replace(QUOTED, ' ').match(FUNCTION_WORDS) ?? [];
      if (new Set(words.map(w => w.toLowerCase())).size >= 3) out.push(line.trim());
    }
  return out;
}

module.exports = { germanCommentLines };
