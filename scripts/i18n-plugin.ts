/**
 * Translation at build time. In components and pages (.tsx) every text people read becomes a call: 'Save file' → t('Save
 * file'), <p>{n} notes in <b>{title}</b></p> → <p>{x('{0} notes in <1>{1}</1>', …)}</p>, so the source stays plain
 * English and new text is found by itself. 'a' + n + (n === 1 ? '' : 's') and the same in JSX become one message for
 * each case, because other languages change the whole sentence.
 *
 * Text made in src/lib and src/state is only listed (kind "say"): it stays English there and is translated where it is
 * shown, by say() (src/i18n/index.ts). In components, {error}, {job.detail} and the like get say() here.
 *
 * scripts/i18n.ts lists all messages and checks the translations; src/i18n/ignore.json has the texts that are none.
 */
import fs from 'node:fs';
import path from 'node:path';
import MagicString from 'magic-string';
import ts from 'typescript';
import type { Plugin } from 'vite';
import { keyOf } from '../src/i18n/format.ts';

export interface Found {
  msg: string;
  /** t: in a component; say: made by the engine code, translated where it is shown */
  kind: 't' | 'say';
}

const ignore = new Set<string>(JSON.parse(fs.readFileSync(new URL('../src/i18n/ignore.json', import.meta.url), 'utf8')));

/** attributes that never hold text to read */
const NOT_TEXT = /^(class(Name)?|id|type|role|key|href|to|src|value|name|htmlFor|style|d|viewBox|fill|stroke.*|as|variant|size|rel|target|accept|inputMode|autoComplete|data-.*|aria-(live|sort|haspopup|current|controls|labelledby|describedby|hidden)|lang|dir|method|preserveAspectRatio|transform|points|testId|pattern|form|kind|tone|side|align|mode|look|page|event|by|engine|.*Class(Name)?|glow|enterKeyHint|playsInline|preload)$/;
/** elements that are part of a sentence */
const INLINE = /^(a|b|i|em|strong|code|kbd|span|br|sup|sub|abbr|u|small|time|Link|NavLink|In|Ext|Kbd|Key|Mono|ExternalLink|[A-Z]\w*Link)$/;
/** calls whose texts are names, not something to read */
const NOT_CALL = /^(cn|clsx|console\.\w+|require|import|fetch|matchMedia|document\.\w+|window\.\w+EventListener|localStorage\.\w+|sessionStorage\.\w+|.*\.(querySelector(All)?|getAttribute|setAttribute|removeAttribute|closest|matches|addEventListener|removeEventListener|getItem|setItem|removeItem|includes|startsWith|endsWith|indexOf|split|join|replace(All)?|match|test|has|get|getContext|postMessage|getPropertyValue|setProperty|transaction|objectStore|localeCompare|toBlob|append))$/;
/** values that are texts made by the engine code */
const SAY = /^(error|err|message|msg|detail|warning|warnings|w|body|hint|note|reason|label|description|blurb|help|summary|status|text|short|long|tip|why|problem|sub|subtitle|caption|advice|difficulty|tb)$/;

/** modules of plain data with text in them */
const DATA = /\/(accuracyStats|lib\/credits|seo\/catalog|guitar\/(tuning|soundNames)|audio\/presets|sheetKeys|render\/(backgrounds|decals|settings)|titleCard\/(patterns|presets)|tempoUnits|coverStyles|export\/types|transcription\/pipeline|importStore)'$/;
/** attributes that may be given a text made by the engine code: title={o.hint} */
const SAY_ATTR = /^(title|label|hint|aria-label|placeholder|alt|body|sub|note|description|text|warning|error|message|detail)$/;

const letters = (s: string) => /[A-Za-z]{2}/.test(s.replace(/\{\d+\}|<\/?\d+\/?>/g, ' '));

/** Does a text in quotes read like something for people? (A text between tags always does.) */
export function prose(s: string): boolean {
  if (!letters(s) || ignore.has(s)) return false;
  const p = s.replace(/\{\d+\}/g, '0').trim();
  if (/^(https?:|\/|\.|#|@|data:|blob:|mailto:|--|var\(|rgba?\(|hsl|url\(|M\d|translate|calc|application\/|audio\/|image\/|video\/)/.test(p)) return false;
  if (/^\d+(st|nd|rd|th) [a-z]/.test(p)) return true;
  if (/^[A-Z][a-z]+(['’][a-z]+)?[.!?:…]?$/.test(p) || /^[A-Z][a-z]+-[a-z]+$/.test(p)) return true;
  if (!/\s/.test(p)) return /…$/.test(p);
  if (/[{}]|=>|\w=[\w"'#]|;\s*$|[\w-]+:\s?[^\s;]+;|\bpx\b|^\d+(\.\d+)?(px|rem|em|%|ms|s)\b/.test(p)) return false;
  // class names: words with - : [ / inside, or all lower case without a common small word
  const words = p.split(/\s+/);
  if (words.filter((w) => /^[a-z0-9!-]+[-:[/][^\s]*$/.test(w)).length > words.length / 3 && !/[A-Z“”,.]/.test(p.replace(/\[[^\]]*\]/g, ''))) return false;
  return /[A-Z]/.test(p) || /\b(a|an|the|of|in|on|to|and|or|is|are|not|no|with|for|at|from|by|it|you|your|this|than|then|all|first|last|per|each|left|right|ago|later|before|after)\b/.test(p);
}

/** The text between tags as React sees it: lines joined, their ends trimmed. */
function jsxText(s: string): string {
  const lines = s.split(/\r\n|\n|\r/);
  const last = lines.reduce((a, l, i) => (/[^ \t]/.test(l) ? i : a), 0);
  let out = '';
  lines.forEach((l, i) => {
    let v = l.replace(/\t/g, ' ');
    if (i !== 0) v = v.replace(/^ +/, '');
    if (i !== lines.length - 1) v = v.replace(/ +$/, '');
    if (v) out += i === last || i === lines.length - 1 ? v : `${v} `;
  });
  // (a last line that is only blanks adds nothing, but the join above may have left one)
  if (last < lines.length - 1) out = out.replace(/ $/, '');
  return out.replace(/&nbsp;/g, '\u00a0').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

type Piece = string | { value: ts.Expression } | { when: ts.Expression; yes: Piece[]; no: Piece[] } | { el: ts.JsxElement | ts.JsxSelfClosingElement; inside: Piece[] | null };

const str = (n: ts.Node): string | null => (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : null);
const plain = (n: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(n) ? plain(n.expression) : n);

export function transform(code: string, file: string, change: boolean): { found: Found[]; ms: MagicString | null } {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Found[] = [];
  const kind = change ? 't' : 'say';
  let used = false;

  /** a template or a sum of texts and values, as pieces; null: not text */
  const textPieces = (e: ts.Expression): Piece[] | null => {
    const n = plain(e);
    const s = str(n);
    if (s !== null) return [s];
    if (ts.isTemplateExpression(n)) return [n.head.text, ...n.templateSpans.flatMap((q): Piece[] => [...part(q.expression), q.literal.text])];
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = textPieces(n.left);
      const b = textPieces(n.right);
      return a || b ? [...(a ?? part(n.left)), ...(b ?? part(n.right))] : null;
    }
    return null;
  };
  /** a value inside a text; a choice between texts is kept as one, to write each case out */
  const part = (e: ts.Expression): Piece[] => {
    const n = plain(e);
    const whole = textPieces(n);
    if (whole) return whole;
    if (ts.isConditionalExpression(n)) {
      const yes = textPieces(n.whenTrue) ?? (ts.isConditionalExpression(plain(n.whenTrue)) ? part(n.whenTrue) : null);
      const no = textPieces(n.whenFalse) ?? (ts.isConditionalExpression(plain(n.whenFalse)) ? part(n.whenFalse) : null);
      if (yes && no) return [{ when: n.condition, yes, no }];
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const yes = textPieces(n.right);
      if (yes) return [{ when: n.left, yes, no: [] }];
    }
    return [{ value: e }];
  };

  const tag = (n: ts.JsxElement | ts.JsxSelfClosingElement) => (ts.isJsxElement(n) ? n.openingElement.tagName : n.tagName).getText(sf);

  const childPieces = (kids: readonly ts.JsxChild[]): Piece[] | null => {
    const out: Piece[] = [];
    for (const k of kids) {
      if (ts.isJsxText(k)) out.push(jsxText(k.text));
      else if (ts.isJsxExpression(k)) {
        if (!k.expression) continue; // a comment
        if (k.dotDotDotToken) return null;
        out.push(...part(k.expression));
      } else if (ts.isJsxFragment(k)) return null;
      else if (ts.isJsxSelfClosingElement(k)) out.push({ el: k, inside: null });
      else {
        const inside = INLINE.test(tag(k)) ? childPieces(k.children) : null;
        out.push({ el: k, inside: inside && inside.some((p) => typeof p === 'string' ? /\S/.test(p) : true) ? inside : null });
      }
    }
    return out;
  };

  const hasText = (p: Piece[]): boolean => p.some((q) => (typeof q === 'string' ? letters(q) : 'when' in q ? hasText(q.yes) || hasText(q.no) : false));
  const cases = (p: Piece[]): number => p.reduce((n, q) => (typeof q !== 'string' && 'when' in q ? n * (cases(q.yes) + cases(q.no)) : typeof q !== 'string' && 'el' in q && q.inside ? n * cases(q.inside) : n), 1);

  /** the code for a message: one call, or a choice of calls when the text depends on something */
  const write = (pieces: Piece[], rich: boolean): string => {
    // the first choice in the text (also inside an element) is moved out to the front
    const open = (p: Piece[]): { when: ts.Expression; yes: Piece[]; no: Piece[] } | null => {
      for (let i = 0; i < p.length; i++) {
        const q = p[i];
        if (typeof q === 'string' || 'value' in q) continue;
        const put = (r: Piece[]) => [...p.slice(0, i), ...r, ...p.slice(i + 1)];
        if ('when' in q) return { when: q.when, yes: put(q.yes), no: put(q.no) };
        const deeper = q.inside && open(q.inside);
        if (deeper) return { when: deeper.when, yes: put([{ el: q.el, inside: deeper.yes }]), no: put([{ el: q.el, inside: deeper.no }]) };
      }
      return null;
    };
    const c = open(pieces);
    if (c) return `(${emit(c.when)}) ? ${write(c.yes, rich)} : ${write(c.no, rich)}`;
    const values: string[] = [];
    const els: string[] = [];
    const text = (p: Piece[]): string =>
      p
        .map((q) => {
          if (typeof q === 'string') return q;
          if ('value' in q) {
            const v = emit(q.value);
            return `{${values.push(sayable(q.value) && !v.startsWith('__say(') ? `__say(${v})` : v) - 1}}`;
          }
          if ('el' in q) {
            const i = els.push('') - 1;
            if (!q.inside) {
              els[i] = `() => ${emit(q.el)}`;
              return `<${i}/>`;
            }
            const inner = text(q.inside);
            const e = q.el as ts.JsxElement;
            els[i] = `(__c) => ${emit(e.openingElement)}{__c}${e.closingElement.getText(sf)}`;
            return `<${i}>${inner}</${i}>`;
          }
          return '';
        })
        .join('');
    const full = text(pieces);
    // blanks at the ends stay outside the message
    const msg = full.trim();
    if (!letters(msg)) {
      if (!rich) return values.length ? `\`${full.replace(/[`\\$]/g, '\\$&').replace(/\{(\d+)\}/g, (_, i: string) => `\${${values[Number(i)]}}`)}\`` : JSON.stringify(full);
      if (!values.length && !els.length) return JSON.stringify(full);
    }
    const [before, after] = [/^\s*/.exec(full)![0], full.trim() ? /\s*$/.exec(full)![0] : ''];
    if (letters(msg)) found.push({ msg, kind });
    used = true;
    const call = rich && (values.length || els.length) ? `__x(${JSON.stringify(msg)}, [${values.join(', ')}]${els.length ? `, [${els.join(', ')}]` : ''})` : `__t(${JSON.stringify(msg)}${values.length ? `, [${values.join(', ')}]` : ''})`;
    if (!before && !after) return call;
    return rich ? `<>{${JSON.stringify(before)}}{${call}}{${JSON.stringify(after)}}</>` : `(${JSON.stringify(before)} + ${call} + ${JSON.stringify(after)})`;
  };

  /** Is a text in quotes here one to read? */
  const reads = (n: ts.Expression): boolean => {
    let c: ts.Node = n;
    for (let p = n.parent, i = 0; p && i < 40; c = p, p = p.parent, i++) {
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isTypeNode(p) || ts.isCaseClause(p) || ts.isEnumMember(p) || ts.isElementAccessExpression(p) || ts.isTaggedTemplateExpression(p)) return false;
      if (ts.isPropertyAssignment(p) && p.name === c) return false;
      if (ts.isPropertyAssignment(p) && /^(className|id|key|kind|type|value|code|href|to|path|url|src|font|family|fontFamily|testId|mime|accept|file|dash|css|v|cls)$/.test(p.name.getText(sf))) return false;
      if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.InKeyword].includes(p.operatorToken.kind)) return false;
      if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression !== c && (NOT_CALL.test(p.expression.getText(sf)) || /^(RegExp|URL|Set|Map|Worker|Blob|File|CustomEvent|Event|DOMException)$/.test(p.expression.getText(sf)))) return false;
      if (ts.isJsxAttribute(p)) return !NOT_TEXT.test(p.name.getText(sf));
      if (ts.isFunctionLike(p) || ts.isBlock(p) || ts.isSourceFile(p) || ts.isJsxExpression(p)) {
        if (!ts.isJsxExpression(p)) return true;
      }
    }
    return true;
  };

  /** inside format={(x) => 'neutral'}: what a slider shows */
  const within = (n: ts.Node, name: string): boolean => {
    for (let p = n.parent; p && !ts.isJsxElement(p); p = p.parent) if (ts.isJsxAttribute(p)) return p.name.getText(sf) === name;
    return false;
  };

  const edits = (root: ts.Node): { from: number; to: number; code: string }[] => {
    const out: { from: number; to: number; code: string }[] = [];
    const visit = (n: ts.Node): void => {
      if (change && (ts.isJsxElement(n) || ts.isJsxFragment(n))) {
        if (ts.isJsxElement(n)) visit(n.openingElement);
        children(n.children);
        return;
      }
      if (change && ts.isJsxAttribute(n) && SAY_ATTR.test(n.name.getText(sf)) && n.initializer && ts.isJsxExpression(n.initializer) && n.initializer.expression && sayable(n.initializer.expression)) {
        const e = n.initializer.expression;
        used = true;
        out.push({ from: e.getStart(sf), to: e.getEnd(), code: `__say(${e.getText(sf)})` });
        return;
      }
      if (ts.isExpression(n) && !ts.isJsxElement(n) && !ts.isJsxFragment(n)) {
        const attr = ts.isJsxAttribute(n.parent);
        const holder = attr ? n.parent : ts.isJsxExpression(n.parent) && ts.isJsxAttribute(n.parent.parent) ? n.parent.parent : null;
        const p = textPieces(n);
        if (p) {
          const only = p.map((q, i) => (typeof q === 'string' ? q : `{${i}}`)).join('');
          const all = (r: Piece[]): string => r.map((q) => (typeof q === 'string' ? q : 'when' in q ? `${all(q.yes)} ${all(q.no)}` : '{0}')).join('');
          // where only text can be, a single word is one too: label="off", { badge: 'NEW' }
          const surely = (holder && SAY_ATTR.test(holder.name.getText(sf))) || within(n, 'format') || (ts.isPropertyAssignment(n.parent) && n.parent.initializer === n && /^(label|title|hint|text|badge|short|long|sub|description)$/.test(n.parent.name.getText(sf)));
          if (reads(n) && !ignore.has(only) && (prose(p.length === 1 ? only : all(p)) || (change && surely && letters(all(p)) && !/^[\w-]+:/.test(all(p)))) && cases(p) <= 12) {
            const w = write(p, false);
            out.push({ from: n.getStart(sf), to: n.getEnd(), code: attr ? `{${w}}` : `(${w})` });
            return;
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    /** the text runs between block elements each become one message */
    const children = (kids: readonly ts.JsxChild[]): void => {
      const block = (k: ts.JsxChild) => ts.isJsxFragment(k) || ((ts.isJsxElement(k) || ts.isJsxSelfClosingElement(k)) && !INLINE.test(tag(k)) && !(ts.isJsxSelfClosingElement(k) && !/^[A-Z]\w*(Panel|Dialog|Section|Row|List|Table|Notice)$/.test(tag(k))));
      let run: ts.JsxChild[] = [];
      const done = (): void => {
        // what is no text at the ends stays outside: icons, and elements with their own text
        const isText = (k: ts.JsxChild) => (ts.isJsxText(k) && /\S/.test(k.text)) || (ts.isJsxExpression(k) && !!k.expression && !ts.isJsxElement(plain(k.expression)));
        const words = (k: ts.JsxChild) => ts.isJsxText(k) && letters(k.text);
        const texty = (k: ts.JsxChild) => words(k) || (ts.isJsxExpression(k) && !!k.expression && (() => { const q = part(k.expression); return q.length > 0 && hasText(q); })());
        while (run.length && !isText(run[0]) && !(ts.isJsxElement(run[0]) && INLINE.test(tag(run[0])))) visit(run.shift()!);
        while (run.length && !isText(run[run.length - 1]) && !(ts.isJsxElement(run[run.length - 1]) && INLINE.test(tag(run[run.length - 1] as ts.JsxElement)))) visit(run.pop()!);
        const p = run.some(texty) ? childPieces(run) : null;
        // several values or elements beside each other without words between them are no sentence
        if (p && run.some((k) => texty(k)) && hasText(p.filter((q) => typeof q === 'string' || 'when' in q)) && cases(p) <= 12) {
          const single = run.length === 1 && ts.isJsxExpression(run[0]);
          if (!(single && !hasText(p))) {
            const a = run[0].getFullStart();
            const w = write(p, true);
            out.push({ from: ts.isJsxText(run[0]) ? run[0].getFullStart() : run[0].getStart(sf), to: run[run.length - 1].getEnd(), code: `{${w}}` });
            void a;
            run = [];
            return;
          }
        }
        for (const k of run) {
          if (ts.isJsxText(k) && letters(k.text)) {
            const full = jsxText(k.text);
            out.push({ from: k.getFullStart(), to: k.getEnd(), code: `{${write([full], true)}}` });
          } else if (ts.isJsxExpression(k) && k.expression && sayable(k.expression)) {
            used = true;
            out.push({ from: k.expression.getStart(sf), to: k.expression.getEnd(), code: `__say(${emit(k.expression)})` });
          } else visit(k);
        }
        run = [];
      };
      for (const k of kids) {
        if (block(k)) {
          done();
          visit(k);
        } else run.push(k);
      }
      done();
    };
    if (ts.isJsxElement(root) || ts.isJsxFragment(root)) visit(root);
    else if (root === sf) ts.forEachChild(sf, visit);
    else visit(root);
    return out;
  };
  /** {error}, {job.detail}, {text.warning}… */
  const sayable = (e: ts.Expression): boolean => {
    const n = plain(e);
    // keyName(k), readerFacts(s): a function that makes a text
    if (ts.isCallExpression(n)) return /(^say|[a-z](Name|Label|Text|Facts|Summary|Message|Hint|Note|Reason|Warning|Time))$/.test(n.expression.getText(sf)) && !/^(__|say|set|on)|format/.test(n.expression.getText(sf));
    const name = ts.isIdentifier(n) ? n.text : ts.isPropertyAccessExpression(n) ? n.name.text : '';
    return SAY.test(name) || /^[A-Z][A-Z]+_[A-Z_]+$/.test(name);
  };
  const emit = (n: ts.Node): string => {
    const from = n.getStart(sf);
    let out = '';
    let at = from;
    if (change && ts.isExpression(n) && !ts.isJsxElement(n) && sayable(n as ts.Expression) && ts.isJsxExpression(n.parent) && !ts.isJsxAttribute(n.parent.parent)) {
      used = true;
      return `__say(${code.slice(from, n.getEnd())})`;
    }
    for (const e of edits(n)) {
      out += code.slice(at, e.from) + e.code;
      at = e.to;
    }
    return out + code.slice(at, n.getEnd());
  };

  const all = edits(sf);
  if (!change) return { found, ms: null };
  const ms = new MagicString(code);
  // plain data with text in it: import { HOME } → the same data in the language shown
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !DATA.test(s.moduleSpecifier.getText(sf)) || !s.importClause?.namedBindings || !ts.isNamedImports(s.importClause.namedBindings)) continue;
    for (const e of s.importClause.namedBindings.elements) {
      if (e.isTypeOnly || e.propertyName || !/^[A-Z][A-Z_]+$/.test(e.name.text)) continue;
      ms.overwrite(e.getStart(sf), e.getEnd(), `${e.name.text} as __${e.name.text}`);
      ms.appendLeft(s.getEnd(), `\nconst ${e.name.text} = __data(__${e.name.text});`);
      used = true;
    }
  }
  for (const e of all) ms.overwrite(e.from, e.to, e.code);
  if (!used) return { found, ms: null };
  ms.prepend(`import { t as __t, say as __say, localized as __data } from '/src/i18n/index.ts';\nimport { x as __x } from '/src/i18n/rich.tsx';\nvoid __say, __x, __t, __data;\n`);
  return { found, ms };
}

const root = path.resolve(import.meta.dirname, '..');
/** components and pages; the owner's admin stays English */
export const translated = (file: string): boolean => {
  const f = path.relative(root, file).replaceAll('\\', '/');
  return /^src\/(components|pages)\/.*\.tsx$/.test(f) && !/^src\/(components\/admin\/|pages\/Admin)/.test(f);
};
/** engine code whose texts are shown somewhere */
export const spoken = (file: string): boolean => {
  const f = path.relative(root, file).replaceAll('\\', '/');
  return /^src\/(lib|state|components)\/.*\.ts$/.test(f) && !/\.d\.ts$|^src\/lib\/(accuracyStats|credits|share\/(admin|usage|format)|geom\/.*|omr\/homr\/(vocabulary|musicxml|model|subdiv2d|boxes|staffImage|xml|pipeline)|score\/xml|guitar\/tabMusicXml|sheet\/(stub|retime)|render\/titleCard\/assets|music\/(theory|demo)|isolation|analytics)\.ts$/.test(f);
};

export type Locale = Record<string, string>;
export const localeFile = (lang: string, part: string): string => path.join(root, `src/i18n/locales/${lang}/${part}.json`);
export const PARTS = ['app', 'engine', 'pages'] as const;

export function messagesFor(lang: string): { m: Locale; p: [string, string][] } {
  const m: Locale = {};
  const p: [string, string][] = [];
  // a stand-in language (tests/e2e/i18n.mjs): every message in brackets, so text that is not one shows
  const fake = process.env.I18N_FAKE ? (JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/messages.json'), 'utf8')) as Record<string, Locale>) : null;
  for (const f of PARTS) {
    const file = localeFile(lang, f);
    const x: Locale = fake ? Object.fromEntries(Object.keys(fake[f]).map((m) => [m, `⟦${m}⟧`])) : fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    for (const [from, to] of Object.entries(x)) {
      if (from === to) continue;
      if (f === 'engine' && /\{\d+\}/.test(from)) p.push([from, to]);
      else m[keyOf(from)] = to;
    }
  }
  return { m, p };
}

export function i18n(): Plugin {
  return {
    name: 'piano2vision-i18n',
    enforce: 'pre',
    resolveId: (id) => (id.startsWith('virtual:i18n/') ? `\0${id}` : null),
    load(id) {
      const v = /^\0virtual:i18n\/(\w+)$/.exec(id);
      if (!v) return null;
      for (const f of PARTS) if (fs.existsSync(localeFile(v[1], f))) this.addWatchFile(localeFile(v[1], f));
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(messagesFor(v[1])))})`;
    },
    transform(code, id) {
      const file = id.split('?')[0];
      if (!translated(file)) return null;
      const { ms } = transform(code, file, true);
      return ms && { code: ms.toString(), map: ms.generateMap({ hires: true, source: file }) };
    },
  };
}
