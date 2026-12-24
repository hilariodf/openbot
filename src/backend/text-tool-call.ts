const CALL_NAME = String.raw`(?:[\w.-]+:|[|｜]DSML[|｜])?(?:function_calls?|tool_calls?|invoke|execute)`;
const CALL_ENDING = new RegExp(
  String.raw`(?:^|\n)[ \t]*(?:<${CALL_NAME}\b[^>]*>[\s\S]*</${CALL_NAME}>|<｜tool▁calls▁begin｜>[\s\S]*<｜tool▁calls▁end｜>|\[Assistant tool call\]:[ \t]*[\w.-]+\([\s\S]*\))\s*$`,
  "u",
);

const TAG_NAME = String.raw`[|｜]DSML[|｜] ?\w+|(?:[\w.-]+:)?(?:function_calls?|tool_calls?|arg_key|arg_value|invoke|execute|function|parameter)\b(?::[\w.-]+)?`;
const TAG = new RegExp(`<(/?)(${TAG_NAME})([^<>]*)>`, "gu");
const ONLY_TAG = new RegExp(String.raw`^<(/?)(${TAG_NAME})\s*>$`, "u");
const TOOL_CALL_ONLY_NAME = /DSML|function_call|tool_call|arg_/u;

const CODE =
  /(^|\n)([ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?)(`{3,}|~{3,})[\s\S]*?(?:\n[ \t>]*\3[`~]*[ \t]*(?=\n|$)|$)|`[^`\n]+`/gu;
const TAG_IS_NAMED = /[:：]$/u;
const CALL_WITHOUT_OPENING = /(?:\}|(?:^|\n)[ \t]*[\w-]+(?:[._][\w-]+)+)$/u;
const SENTENCE_GOES_ON = /[\p{L}\p{M}\p{N},，、;(（[]$/u;
const LATIN_WORD = /[\p{Script=Latin}\p{N}]$/u;

const DEEPSEEK_BEGIN = "<｜tool▁calls▁begin｜>";
const DEEPSEEK_END = "<｜tool▁calls▁end｜>";
const COMPACTED_CALL = "[Assistant tool call]:";
const STARTS_WITH_TAG = new RegExp(String.raw`^</?(?:[\w.:-]*$|[|｜]|${TAG_NAME})`, "u");

const HIDDEN = "\uFFFC";

function hideCode(text: string): string {
  return text.replace(CODE, (code) => code.replace(/\S/gu, (character) => HIDDEN.repeat(character.length)));
}

function startsLine(text: string, at: number): boolean {
  return text.slice(text.lastIndexOf("\n", at - 1) + 1, at).trim() === "";
}

function leftoverTagsStart(prose: string): number | null {
  const tags: { closing: boolean; name: string }[] = [];
  let end = prose.trimEnd().length;
  let start = end;
  while (end > 0) {
    const at = prose.lastIndexOf("<", end - 1);
    const tag = at === -1 ? null : ONLY_TAG.exec(prose.slice(at, end));
    if (!tag) break;
    tags.push({ closing: tag[1] === "/", name: tag[2] ?? "" });
    start = at;
    end = prose.slice(0, at).trimEnd().length;
  }
  if (!tags.some((tag) => TOOL_CALL_ONLY_NAME.test(tag.name))) return null;
  const open: string[] = [];
  for (const tag of tags.reverse()) {
    if (!tag.closing) open.push(tag.name);
    else if (open.at(-1) === tag.name) open.pop();
  }
  if (open.length > 0) return null;
  const before = prose.slice(0, end);
  if ([...before.matchAll(TAG)].some((tag) => tag[1] === "")) return null;
  if (TAG_IS_NAMED.test(before) || CALL_WITHOUT_OPENING.test(before)) return null;
  const gap = prose.slice(end, start);
  const inSentence = !gap.includes("\n") && SENTENCE_GOES_ON.test(before);
  const joined = gap === "" && (tags.length > 1 || LATIN_WORD.test(before));
  return inSentence && !joined ? null : start;
}

function lastCallStart(prose: string, tags: RegExpExecArray[], cutBefore: boolean): number | null {
  if (prose.endsWith(DEEPSEEK_END)) return prose.lastIndexOf(DEEPSEEK_BEGIN);
  const compacted = prose.endsWith(")") ? prose.lastIndexOf(COMPACTED_CALL) : -1;
  if (compacted !== -1) return CALL_ENDING.test(prose.slice(compacted)) ? compacted : null;
  for (let after = tags.at(-1); after && after.index >= prose.length; after = tags.at(-1)) tags.pop();
  const last = tags.at(-1);
  if (!last || last.index + last[0].length !== prose.length) return null;
  if (last[1] === "") return cutBefore ? last.index : null;
  let depth = 0;
  for (let index = tags.length - 1; index >= 0; index -= 1) {
    const tag = tags[index];
    if (!tag || tag[2] !== last[2]) continue;
    depth += tag[1] === "/" ? 1 : -1;
    if (depth === 0) return CALL_ENDING.test(prose.slice(tag.index)) ? tag.index : null;
  }
  return null;
}

export function mayStartToolText(prefix: string): boolean {
  return STARTS_WITH_TAG.test(prefix) || COMPACTED_CALL.startsWith(prefix) || prefix.startsWith(COMPACTED_CALL);
}

export function endsWithToolCall(answer: string): boolean {
  return CALL_ENDING.test(answer);
}

export function withoutLeftoverToolTags(answer: string): string {
  if (!answer.trimEnd().endsWith(">")) return answer;
  const start = leftoverTagsStart(hideCode(answer));
  return start === null ? answer : answer.slice(0, start).trimEnd();
}

export function withoutToolCallEnding(answer: string): string {
  const prose = hideCode(answer);
  const tags = [...prose.matchAll(TAG)];
  let end = prose.trimEnd().length;
  let cut = false;
  while (end > 0) {
    const start = lastCallStart(prose.slice(0, end), tags, cut);
    if (start === null || start === -1 || !startsLine(prose, start)) break;
    cut = true;
    end = prose.slice(0, start).trimEnd().length;
  }
  return cut ? answer.slice(0, end) : answer;
}
