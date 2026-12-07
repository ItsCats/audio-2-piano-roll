/** Settings → "My shared links": the share links made on this device, to copy or delete. */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Section } from '../ui';
import { myShares, onMySharesChange, type MyShare } from '../../lib/share/api';
import { ShareLinkRow } from './ShareLinkRow';

export function MySharedLinks() {
  const [list, setList] = useState<MyShare[]>(() => myShares());
  const ref = useRef<HTMLDivElement>(null);
  const { hash } = useLocation();
  useEffect(() => onMySharesChange(() => setList(myShares())), []);
  useEffect(() => {
    if (hash === '#shared-links') ref.current?.scrollIntoView({ block: 'start' });
  }, [hash]);
  return (
    <div id="shared-links" ref={ref} className="scroll-mt-4" data-testid="my-shared-links">
      <Section title="My shared links">
        <p className="text-[12.5px] leading-relaxed text-ink-300">
          Links to sheet music you shared from this device (Studio → Export → Share sheet music link). Anyone with a link can open it. Deleting a link
          removes it for everyone. These links are listed only in this browser: if you clear its data, you can’t delete them from here anymore (see{' '}
          <Link to="/privacy#share-links" className="text-accent-400 hover:text-accent-300">
            Privacy
          </Link>
          ).
        </p>
        {list.length ? (
          <div className="mt-2 flex flex-col gap-2">
            {list.map((s) => (
              <ShareLinkRow key={s.id} share={s} showTitle />
            ))}
          </div>
        ) : (
          <p className="mt-1 text-[12.5px] text-ink-400">You haven’t shared anything from this device.</p>
        )}
      </Section>
    </div>
  );
}
