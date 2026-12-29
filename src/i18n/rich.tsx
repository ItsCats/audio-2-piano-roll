/** x(): a message with elements in it, put back in the order the translation has them (see scripts/i18n-plugin.ts). */
import { Fragment, type ReactNode } from 'react';
import { raw } from './index';

type Part = ReactNode | ((children?: ReactNode) => ReactNode);

const TOKEN = /\{(\d+)\}|<(\d+)\/>|<(\d+)>|<\/(\d+)>/g;

/** `values`: the {n}. `elements`: the <n>, each made around its (translated) content. */
export function x(msg: string, values: readonly ReactNode[], elements: readonly ((children?: ReactNode) => ReactNode)[] = []): ReactNode {
  const text = raw(msg);
  const re = new RegExp(TOKEN);
  const read = (until: string | null): ReactNode[] => {
    const out: ReactNode[] = [];
    let at = re.lastIndex;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m.index > at) out.push(text.slice(at, m.index));
      at = re.lastIndex;
      const [, value, empty, open, close] = m;
      if (value !== undefined) out.push(<Fragment key={`v${value}`}>{values[Number(value)]}</Fragment>);
      else if (empty !== undefined) out.push(<Fragment key={`e${empty}`}>{(elements[Number(empty)] as Part & (() => ReactNode))?.()}</Fragment>);
      else if (open !== undefined) {
        const inside = read(open);
        out.push(<Fragment key={`e${open}`}>{elements[Number(open)]?.(inside)}</Fragment>);
        at = re.lastIndex;
      } else if (close === until) return out;
    }
    if (at < text.length) {
      out.push(text.slice(at));
      re.lastIndex = text.length;
    }
    return out;
  };
  const parts = read(null);
  return parts.length === 1 ? parts[0] : <>{parts}</>;
}
