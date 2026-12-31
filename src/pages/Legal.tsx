/**
 * Privacy (/privacy), Terms (/terms) and Copyright (/copyright). Plain language, specific to what the
 * code actually does: keep these pages true when a feature changes what is downloaded, stored or sent,
 * and move LEGAL_LAST_UPDATED (src/lib/site.ts) forward when the text changes.
 */
import { FILES_HOST } from '../lib/bigFiles';
import { lang } from '../i18n';
import { useEffect, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { TakedownForm } from '../components/share/TakedownForm';
import { cn } from '../components/ui';
import { COPYRIGHT_LINE, LICENSE_WORDS, SOURCE_CODE_URL } from '../lib/credits';
import { CONTACT_EMAIL, CONTACT_URL, COPYRIGHT_EMAIL, LEGAL_LAST_UPDATED, SITE_NAME, SITE_PROCESSING_HOST } from '../lib/site';
import { ANALYTICS_HOST } from '../lib/analytics';

export type LegalPageId = 'privacy' | 'terms' | 'copyright';

const PAGES: { id: LegalPageId; label: string }[] = [
  { id: 'privacy', label: 'Privacy' },
  { id: 'terms', label: 'Terms' },
  { id: 'copyright', label: 'Copyright' },
];

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent-400 underline-offset-2 hover:text-accent-300 hover:underline">
      {children}
    </a>
  );
}

function In({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="text-accent-400 underline-offset-2 hover:text-accent-300 hover:underline">
      {children}
    </Link>
  );
}

function Part({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6">
      <h2 className="text-[17px] font-semibold tracking-tight text-ink-50">{title}</h2>
      <div className="mt-2 flex flex-col gap-2.5 text-[14px] leading-relaxed text-ink-200">{children}</div>
    </section>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-ink-400">{children}</ul>;
}

/** How to reach us: e-mail (when the site has an address) and the public issue tracker. */
function Contact({ email, privateNote }: { email: string; privateNote: string }) {
  return (
    <>
      {email && (
        <p>
          Email:{' '}
          <a href={`mailto:${email}`} className="text-accent-400 underline-offset-2 hover:text-accent-300 hover:underline">
            {email}
          </a>
        </p>
      )}
      <p>
        {email ? 'Or open' : 'Open'} an issue on <Ext href={CONTACT_URL}>the project’s GitHub issues page</Ext>. Issues are public, so
        don’t put private details there{email ? ': email us instead.' : `. ${privateNote}`}
      </p>
    </>
  );
}

function Privacy() {
  return (
    <>
      <p className="text-[15px] leading-relaxed text-ink-100">
        The short version: {SITE_NAME} has no accounts and no ads. It counts visits, imports and exports without cookies and without knowing who you are. Your music stays on your device, unless you
        choose to share a song’s sheet music with a link.
      </p>

      <Part title="What stays on your device">
        <p>
          The songs you import (and, for guitar tabs of a full song, the guitar on its own), your microphone recordings, sheet music files and photos, your
          library, your edits and your settings are processed and saved in this browser on this device (in the browser’s own storage, called IndexedDB and local storage).{' '}
          {SITE_PROCESSING_HOST ? 'They are not uploaded to us, except audio sent to our processing server (see below).' : 'They are not uploaded to us.'}{' '}
          The one exception is a song you choose to share with a link (see <a href="#share-links" className="text-accent-400 underline-offset-2 hover:underline">Share links</a>).
        </p>
        <p>
          The note finder, which listens to the music and writes out the notes, runs inside your browser too. We can’t see your songs (except ones you share), and we can’t get them back
          for you if they are deleted. To keep a copy or move them to another device, use <b>My Library → Back up</b>. It saves a file on your device; nothing is uploaded.
        </p>
      </Part>

      <Part title="What your browser downloads">
        <p>
          The first time they are needed, your browser downloads the app, the AI models (note detection, voice and drum separation, the high-accuracy
          piano model and the sheet-music reader) and the piano sounds, {FILES_HOST ? <>from this site and from our file storage at Cloudflare (<b>{FILES_HOST}</b>)</> : 'all from this site'}. It keeps them so they don’t have to download again. The
          fonts are part of the app; no outside font services are used.
        </p>
      </Part>

      <Part title="What can leave your device">
        <List>
          <li>
            <b>Hosting.</b> This site is hosted by Netlify. Like any website, its servers see your IP address, your browser type and which pages and
            files are requested, and keep this in logs for a limited time to run and protect the service. See{' '}
            <Ext href="https://www.netlify.com/privacy/">Netlify’s privacy policy</Ext>. Your songs are not part of these requests, unless you share one.
          </li>
          {FILES_HOST && (
            <li id="file-storage">
              <b>File storage.</b> The AI models and the instrument sounds are kept at Cloudflare (<b>{FILES_HOST}</b>). When your browser downloads
              one, Cloudflare sees your IP address, your browser type and which file it is, like any website. It is only a download: your songs,
              recordings and settings are not sent there. If Cloudflare can’t be reached, the same file comes from Netlify. See{' '}
              <Ext href="https://www.cloudflare.com/privacypolicy/">Cloudflare’s privacy policy</Ext>.
            </li>
          )}
          <li>
            <b>Share links, only if you make one or send a report.</b> See <a href="#share-links" className="text-accent-400 underline-offset-2 hover:underline">Share links</a> and{' '}
            <a href="#reports" className="text-accent-400 underline-offset-2 hover:underline">Reports and copyright notices</a> below.
          </li>
          <li>
            <b>Visit counts.</b> On {ANALYTICS_HOST}, Cloudflare Web Analytics counts visits so we can see how many people use the site: which
            pages are opened, the site you came from, your browser, device type and country, and how fast pages load. It sets no cookies, stores
            nothing in your browser and does not follow you to other sites. Your songs, recordings and settings are not part of it. See{' '}
            <Ext href="https://www.cloudflare.com/privacypolicy/">Cloudflare’s privacy policy</Ext>.
          </li>
          <li id="use-counts">
            <b>Import and export counts.</b> On {ANALYTICS_HOST}, when an import finishes or you export a file, your browser tells our server that
            it happened, which type it was, whether you use a phone, a tablet or a computer, and whether an import became piano, a piano cover or guitar tab, so we can see how
            people really use the site. The types are: an import from an audio or video file, a
            recording, MIDI or sheet music, and an export as video, PDF, MIDI, MusicXML, WAV, guitar tab or a project file. We store only the day, “import” or “export”, and the
            type, on Netlify, and separate counts of the country, the kind of device, the hour, and piano, piano cover or guitar tab. They are kept apart, so nothing says which
            country goes with which device, hour or type. Netlify works out the country from your IP address; we get only the country, not the city or the
            address. We don’t send or store song names, files, notes, or anything that identifies you, your browser or your song, and we don’t
            store your IP address with a count. Like every request, it passes through Netlify, which uses the IP address briefly to stop
            floods of requests (see Hosting above). After about two days, a day’s counts are added up and only its totals are kept. The demo song isn’t
            counted. If an import fails, your browser sends the reason from a short list (such as “out of
            memory” or “file not supported”), the type of import and the kind of device, never the file’s name. While an import runs we may ask what type of music it is; answering is
            optional, and only the type (such as “pop” or “classical”) is counted, with nothing next to it. If your browser sends a Global Privacy Control or Do Not Track signal, it doesn’t send these counts at all.
          </li>
          <li id="messages">
            <b>Reviews and manga recommendations, only if you send one.</b> We may ask what you think of the site and, on the Japanese and Korean pages, for manga
            recommendations for the person who runs it. If you send one, we store what you wrote, the language of the page and the time, on Netlify, and nothing else: no
            name, no IP address and nothing about your songs. Only the site’s owner reads it, sometimes with Google Translate. A copy is emailed to the owner through our email provider, ImprovMX. On the site it is deleted after a year at the latest.
          </li>
          {SITE_PROCESSING_HOST ? (
            <li>
              <b>Our processing server.</b> This site uses a processing server at <b>{SITE_PROCESSING_HOST}</b> for some imports, unless you enter
              another address in <b>Settings → Processing server</b>. When you import audio, the page checks that the server is online, so it sees
              your IP address. The audio you choose to separate (this can be a file or a recording) is sent to that server to be
              processed.
            </li>
          ) : (
            <li>
              <b>A processing server, only if one is set.</b> It is off unless a server address appears in <b>Settings → Processing server</b>. If
              one is set, the audio you choose to separate is sent to that server. The person who runs that server
              can see it, and their rules apply.
            </li>
          )}
          <li>
            <b>Links you open.</b> Links to GitHub, to the projects on the Credits page and to other sites open those sites, which have their own
            privacy policies.
          </li>
        </List>
      </Part>

      <Part id="share-links" title="Share links">
        <p>
          When you use <b>Share sheet music link</b> in the Studio and confirm, this is uploaded to our server (Netlify stores it for us) and shown to anyone
          who opens the link:
        </p>
        <List>
          <li>the song’s notes and sheet music on each level, with your edits and markings, and its tempo, key and time signature;</li>
          <li>its title, and its artist if the song has one;</li>
          <li>what kind of source it came from (a recording, a MIDI file or sheet music), but not the file or its name.</li>
        </List>
        <p>Nothing else from your device is uploaded: no audio, recordings, videos, pictures, settings or other songs.</p>
        <p>With each link we also store:</p>
        <List>
          <li>when it was made, and its size;</li>
          <li>
            a <b>hashed IP address</b>: your IP address mixed with a secret key and scrambled one way, so we can’t read or recover your address, but we can
            tell when the same connection makes many links. We use it only to limit spam (20 links a day) and to block people whose links are removed for
            copyright again and again;
          </li>
          <li>a scrambled (hashed) copy of the link’s delete code. The code itself is saved only in your browser, so nobody else can delete your link (we can still remove it, see below).</li>
        </List>
        <p>
          <b>How long:</b> a link stays until you delete it or we remove it. The daily counts are deleted after a day. When we remove a link after a
          copyright notice, we keep its data hidden, in case the person who shared it sends a counter-notice and it must be put back, and we keep a small
          record (title, dates, hashed IP address) to recognize repeat infringers. We keep these for up to 3 years.
        </p>
        <p>
          <b>Deleting a link:</b> in the browser you made it with, open <In to="/settings#shared-links">Settings → My shared links</In> (or the Share
          dialog in the Studio) and press <b>Delete this link</b>. It stops working for everyone at once, though a copy can stay in browser caches for a few
          minutes. Lost that browser? Email us the link.
        </p>
      </Part>

      <Part id="reports" title="Reports and copyright notices">
        <p>
          A report about a link stores the reason, the details you write and, only if you give one, your email. A copyright notice stores what its form
          asks for: your name and email, the company you act for, phone and address if you give them, the work you own, the links, your statements and your
          typed signature. Both also store the time and a hashed IP address, to limit spam (10 a day). A copy of each report or notice (without the
          hashed IP address) is emailed to the site owner through our email provider, ImprovMX, so it can be handled quickly.
        </p>
        <p>
          We use this only to check that the request is real and legitimate, to act on it and to contact you about it. We don’t publish it or sell it. We
          pass it on only when the law requires it, for example to the person who shared the link if they dispute the removal. We keep reports and notices
          as long as we need them to handle the request and any dispute, and no longer than 3 years.
        </p>
      </Part>

      <Part title="Cookies and tracking">
        <p>
          {SITE_NAME} sets no cookies, has no ads, and has no accounts or sign-in. The visit counts and the import and export counts above use no cookies and do not
          track you across sites. It uses your browser’s storage only to save your songs, your settings and the delete codes of links you share.
        </p>
      </Part>

      <Part title="Microphone, MIDI keyboard and computer sound">
        <p>
          The microphone, a MIDI keyboard and recording another tab’s sound (<b>Import → Computer sound</b>) are only used when you press the button for them, and your browser asks for
          permission first.{' '}
          {SITE_PROCESSING_HOST
            ? 'The keys you play stay on your device. A recording you import is handled like any other audio: on your device, unless you choose to separate it on the processing server (see above).'
            : 'The sound and the keys you play are handled on your device and are not sent anywhere.'}
        </p>
      </Part>

      <Part id="delete" title="Deleting your data">
        <List>
          <li>
            One song: open <In to="/library">My Library</In> and delete it.
          </li>
          <li>
            A share link: open <In to="/settings#shared-links">Settings → My shared links</In> and press <b>Delete this link</b>. Do this before you
            clear the site’s data: that also deletes the delete codes, and then you’d have to email us to remove a link.
          </li>
          <li>
            Everything: clear this site’s data in your browser’s settings (for example in Chrome: the icon left of the address → Site settings →
            Delete data; on iPhone: Settings → Apps → Safari → Advanced → Website Data). This can’t be undone.
          </li>
        </List>
        <p>
          Browsers can also clear a site’s storage on their own, for example when the device is low on space, or Safari when you haven’t used the
          site for a while. To be safe, save a backup now and then: <b>My Library → Back up</b>.
        </p>
      </Part>

      <Part title="Children">
        <p>
          {SITE_NAME} doesn’t ask anyone for their name, email address or other personal details, whatever their age. Making a share link
          doesn’t either. The only exceptions are a copyright notice, which needs the sender’s name and email, and an email you choose to add to a
          report.
        </p>
      </Part>

      <Part title="Changes">
        <p>
          If anything here changes, we will update this page before the change goes live and change the date at the top.
        </p>
      </Part>

      <Part title="Contact">
        <Contact email={CONTACT_EMAIL} privateNote="If you need to tell us something privately, say so in the issue and we’ll reply with a private way to reach us." />
      </Part>
    </>
  );
}

function Terms() {
  return (
    <>
      <p className="text-[15px] leading-relaxed text-ink-100">
        By using {SITE_NAME} you agree to these terms. They are short, so please read them.
      </p>

      <Part title="A free tool, provided as is">
        <p>
          {SITE_NAME} is free. It is provided “as is”, without any warranty: it may have bugs, lose data, change or stop at any time. As far as the law
          allows, we are not responsible for any loss that comes from using it, including lost songs or recordings. Keep a backup of work you
          care about.
        </p>
        <p>
          The source code is free software under the <Ext href="https://www.gnu.org/licenses/agpl-3.0.html">GNU Affero General Public License</Ext>{' '}
          ({LICENSE_WORDS}), which also comes without warranty: <Ext href={SOURCE_CODE_URL}>source code</Ext>.
        </p>
        <p className="text-[13px] text-ink-300">{COPYRIGHT_LINE}</p>
      </Part>

      <Part id="sharing" title="Your music, and what you share">
        <List>
          <li>Only import music, recordings, videos and sheet music you have the right to use.</li>
          <li>Practicing with a song on your own device is fine.</li>
          <li>
            Publishing what you make (a video, sheet music, a MIDI or MusicXML file) from someone else’s song may need permission from the people who
            own it, such as the songwriter or music publisher, and the record label if the original recording is mixed in.
          </li>
          <li>You are responsible for what you publish and where, including what you share with a share link (see below).</li>
        </List>
      </Part>

      <Part id="share-links" title="Share links">
        <List>
          <li>
            Anyone can make a share link. It puts the notes and sheet music of a song, and its title, on our server, where anyone with the link can see,
            play and download them, and copy them into their own library.
          </li>
          <li>
            Only share music you have the right to share. Sheet music of someone else’s song is usually a copy of their work, even when {SITE_NAME} wrote
            it out. If you share it without permission, you accept that we remove it when the copyright owner asks.
          </li>
          <li>
            By sharing, you let us store the link’s data and show it to anyone who opens the link, and let them download and copy it, until the link is
            deleted or removed. You keep any rights you have.
          </li>
          <li>
            We remove links after a valid copyright notice (see <In to="/copyright">Copyright</In>), and links that break these terms, such as spam or
            offensive titles. We may remove any link at any time.
          </li>
          <li>If links from the same person are removed for copyright again and again, we block them from making new links.</li>
          <li>Up to 20 links a day per connection. Don’t use share links for spam, ads or anything that isn’t sheet music.</li>
          <li>
            You can delete your links from the browser you made them with (<In to="/settings#shared-links">Settings → My shared links</In>).
          </li>
          <li>Shared sheet music is made by the people who share it. We don’t check it before it goes up.</li>
        </List>
      </Part>

      <Part id="recording" title="Recording from other sites and apps">
        <p>
          Check the terms of the website or app you’re playing from (for example a social media app) before you record its audio, with{' '}
          <b>Computer sound</b>, a screen recording or the microphone. Many of them don’t allow it. Only record music you have the rights to use.{' '}
          {SITE_NAME} is not made by, affiliated with or endorsed by any of them.
        </p>
      </Part>

      <Part title="AI results can be wrong">
        <p>
          The notes, the hands, the separated voice and drums, and sheet music read from a PDF or photo are AI estimates. Notes can be missing, extra
          or wrong. Check them before you rely on them. See <In to="/accuracy">how accurate it is</In>.
        </p>
      </Part>

      <Part title="Using the site fairly">
        <p>
          Don’t use {SITE_NAME} for anything illegal, to get around copy protection, or to attack or overload the site.
        </p>
      </Part>

      <Part title="Other people’s work">
        <p>
          The AI models, piano sounds, fonts and libraries in {SITE_NAME} were made by other people and keep their own licenses. See the{' '}
          <In to="/credits">Credits</In> page.
        </p>
      </Part>

      <Part title="Changes">
        <p>We may update these terms. The date at the top shows the latest version; using the site after a change means you accept it.</p>
      </Part>

      <Part title="Contact">
        <Contact email={CONTACT_EMAIL} privateNote="If you need to tell us something privately, say so in the issue and we’ll reply with a private way to reach us." />
      </Part>
    </>
  );
}

function Copyright() {
  const { search } = useLocation();
  const link = new URLSearchParams(search).get('link') ?? '';
  return (
    <>
      <p className="text-[15px] leading-relaxed text-ink-100">How to tell us about a copyright problem, and how to have a share link removed.</p>

      <Part id="share-links" title="Share links">
        <p>
          Visitors can share the sheet music of a song with a link (like <span className="font-mono text-[13px]">/s/AbCd1234</span> on this site). We
          don’t check what people share. That sheet music is stored on our server, and we remove it when the copyright owner asks, as described below.
        </p>
        <p>
          Everything else people import stays in their own browser, so we can’t remove a video or file that someone published somewhere else: please
          report it on the site where it was published, using that site’s copyright form.
        </p>
      </Part>

      <Part id="notice" title="Copyright notice: have a link removed">
        <p>If a share link uses your work without permission, send us a notice with this form, or by email. Include:</p>
        <List>
          <li>your full name and how to reach you (email; phone or address if you like);</li>
          <li>which work is yours;</li>
          <li>the share link(s);</li>
          <li>a statement that you believe in good faith that the use isn’t allowed by the copyright owner, its agent or the law;</li>
          <li>a statement that the notice is accurate and, under penalty of perjury, that you are the owner or allowed to act for them;</li>
          <li>your signature (typing your full name is fine).</li>
        </List>
        <TakedownForm initialLink={link} />
        <p className="text-[13px] text-ink-300">A notice that is knowingly false can make the sender liable for damages. If you’re not sure the use is infringing, ask a lawyer first.</p>
      </Part>

      <Part title="What happens next">
        <p>
          We review notices as soon as we can, usually within a few days. Nothing is removed automatically: we check each notice first. If it is complete
          and valid, we remove the link and reply to you. If something is missing, we’ll ask you for it.
        </p>
        <p>
          A removed link shows that it was removed after a copyright notice. People who share links don’t give us contact details, so this is how they
          find out.
        </p>
      </Part>

      <Part id="counter-notice" title="Counter-notice">
        <p>If your link was removed and you believe it was a mistake, or you had permission, email a counter-notice with:</p>
        <List>
          <li>your full name, address, phone number and email;</li>
          <li>the link that was removed;</li>
          <li>a statement, under penalty of perjury, that you believe in good faith it was removed by mistake or misidentification;</li>
          <li>
            a statement that you consent to the jurisdiction of the federal court for your address (or, outside the United States, any court where we can
            be found), and will accept service from the person who sent the notice;
          </li>
          <li>your signature (typing your full name is fine).</li>
        </List>
        <p>
          We send a copy, with your details, to the person who sent the notice. If they don’t tell us within 10 business days that they have gone to
          court, we may put the link back 10 to 14 business days after we got your counter-notice.
        </p>
      </Part>

      <Part id="repeat-infringers" title="Repeat infringers">
        <p>
          We recognize a sharer by a hashed IP address (see <In to="/privacy#share-links">Privacy</In>). When links from the same sharer are removed after
          valid notices again and again, we block them from making new links, and we may remove their other links.
        </p>
      </Part>

      <Part title="What else this site hosts">
        <p>
          The app itself, the AI models, the piano sounds, the fonts and a demo piece (J. S. Bach’s Prelude in C major, which is in the public
          domain). Everything we use from others is listed with its license on the <In to="/credits">Credits</In> page.
        </p>
        <p>
          If you think one of these uses your work without permission, or a credit is wrong or missing, email us with the same details as a notice
          above (where it is on this site instead of a share link). We’ll look at it as soon as we can, remove or fix it if it’s a problem, and reply to
          you.
        </p>
      </Part>

      <Part title="Contact">
        <Contact
          email={COPYRIGHT_EMAIL}
          privateNote="To send a copyright notice privately, say so in the issue (no personal details needed) and we’ll reply with a private way to send it."
        />
      </Part>
    </>
  );
}

const TITLES: Record<LegalPageId, string> = { privacy: 'Privacy', terms: 'Terms of use', copyright: 'Copyright' };

export default function LegalPage({ page }: { page: LegalPageId }) {
  const { hash } = useLocation();
  // links such as /terms#sharing: the page loads lazily, after the browser looked for the anchor
  useEffect(() => {
    if (hash.length > 1) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [page, hash]);
  return (
    // keyed: switching between the three pages starts at the top
    <div key={page} className="h-full overflow-y-auto">
      <article className="mx-auto flex max-w-3xl flex-col gap-7 px-4 py-8 sm:px-5 md:px-10">
        <header>
          <nav className="flex flex-wrap gap-2" aria-label="Site policies">
            {PAGES.map((p) => (
              <NavLink
                key={p.id}
                to={`/${p.id}`}
                className={({ isActive }) =>
                  cn(
                    'focus-ring rounded-lg px-3 py-1.5 text-[13px] font-medium',
                    isActive ? 'bg-ink-750 text-ink-50 shadow-[inset_0_0_0_1px_var(--color-ink-700)]' : 'bg-ink-800 text-ink-300 hover:text-ink-100',
                  )
                }
              >
                {p.label}
              </NavLink>
            ))}
          </nav>
          <h1 className="mt-5 text-[28px] font-semibold tracking-tight text-ink-50 md:text-[32px]">{TITLES[page]}</h1>
          <p className="mt-1 text-[12.5px] text-ink-400">Last updated {LEGAL_LAST_UPDATED}</p>
          {lang() !== 'en' && <p className="mt-2 text-[13.5px] leading-relaxed text-ink-200">This is a translation to help you read this page. If it differs from the English version, the English version applies.</p>}
        </header>
        {page === 'privacy' ? <Privacy /> : page === 'terms' ? <Terms /> : <Copyright />}
      </article>
    </div>
  );
}
