import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { AI_MEGABYTES } from '../../engine/lama';
import { FileButton } from '../controls';
import balloonsAfter from './balloons-after.webp';
import balloonsBefore from './balloons-before.webp';
import flowerAfter from './flower-after.webp';
import flowerBefore from './flower-before.webp';
import iceAfter from './icecream-after.webp';
import iceBefore from './icecream-before.webp';
import './home.css';

// The marks in these pictures were added for the page. Every "after" picture is a real result from this app.

const QUESTIONS = [
  ['Is it really free?', 'Yes. No account, no payment, and no mark added to your result.'],
  ['Which files can I use?', 'JPG, PNG and WebP photos up to 50 megapixels. MP4, MOV and WebM videos up to 2 minutes on a computer and 30 seconds on a phone.'],
  ['How long does it take?', 'It depends on your device, because your device does the work. A photo is much quicker than a video. A long video can take a while, and you see the time left.'],
  ['Is it legal to remove a watermark?', "Use it on content you own or have permission to edit. Removing a mark from someone else's work can break copyright law."],
] as const;

interface HomeProps {
  opening: boolean; dropping: boolean; onFile: (file: File) => void;
  notice: string;
  /** Messages and unfinished work, shown close to the main button. */
  children: ComponentChildren;
  offline: ComponentChildren;
}

export function Home({ opening, dropping, onFile, notice, children, offline }: HomeProps) {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The bar around the page on phones takes the colour of the page, then goes back to the editor's greys.
    const bars = [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')];
    for (const bar of bars) bar.content = '#ffd68c';
    return () => { for (const bar of bars) bar.content = bar.media.includes('dark') ? '#141414' : '#f7f7f7'; };
  }, []);

  return (
    <div ref={page} class={dropping ? 'home dropping' : 'home'} id="top">
      <div class="hero">
        <div class="bar">
          <a class="brand" href="#top">Watermark Remover</a>
          <nav aria-label="On this page"><a href="#photos">Photos</a><a href="#videos">Videos</a><a href="#questions">Questions</a></nav>
        </div>
        <div class="copy">
          <h1>Remove watermarks from photos and videos</h1>
          <p class="lede">Free, with no sign-up. Your files never leave your device.</p>
          <FileButton label="Choose a photo or video" class="primary" onFile={onFile}>{opening ? 'Opening…' : 'Choose a photo or video'}</FileButton>
          {children}
          <p class="notice">{notice}</p>
        </div>
        <DateDemo />
      </div>
      <main>
        <ol class="ways" aria-label="How it works">
          <li><div class="pic"><div class="corner"><img src={iceBefore} alt="A red box drawn over the date in a photo" width="1100" height="1100" /><i class="box" /></div></div>
            <div class="say"><h2>Mark</h2><p>Drag a box over the watermark, or brush over it.</p></div></li>
          <li><div class="pic"><div class="corner"><img src={iceAfter} alt="The same corner with the date gone" width="1100" height="1100" /></div></div>
            <div class="say"><h2>Remove</h2><p>The AI repaints what was behind it.</p></div></li>
          <li><div class="pic"><img src={iceAfter} alt="The whole clean photo" width="1100" height="1100" /></div>
            <div class="say"><h2>Save</h2><p>Keep the clean copy. Your original is not changed.</p></div></li>
        </ol>

        <section class="wide private">
          <h2>It even works with the internet off</h2>
          <p>The AI downloads once ({AI_MEGABYTES} MB) and then runs on your own phone or laptop. Nothing is uploaded, so nobody else sees your files.</p>
          {offline}
        </section>

        <section id="photos">
          <Slide />
          <div class="wide beside">
            <h2>Slide across to see the name disappear</h2>
            <p>It clears logos, names, dates and text. Busy backgrounds are harder, so zoom in and check before you save.</p>
          </div>
        </section>

        <section id="videos" class="wide film"><VideoDemo /></section>

        <section id="questions" class="wide asked">
          <h2>Questions</h2>
          <dl>{QUESTIONS.map(([q, a]) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}</dl>
        </section>
      </main>
      <footer><button type="button" onClick={() => page.current!.querySelector<HTMLInputElement>('input[type=file]')!.click()}>Choose a photo or video</button></footer>
    </div>
  );
}

function DateDemo() {
  const [gone, setGone] = useState(false);
  return (
    <div class="shot">
      <div class="fade">
        <img src={iceAfter} alt="A hand holding an ice cream" width="1100" height="1100" />
        <img class={gone ? 'wipe gone' : 'wipe'} src={iceBefore} alt="" width="1100" height="1100" />
      </div>
      <button type="button" onClick={() => setGone(!gone)}>{gone ? 'Put it back' : 'Remove this date'}</button>
    </div>
  );
}

function Slide() {
  const [at, setAt] = useState(64);
  return (
    <div class="slide">
      <img loading="lazy" src={balloonsAfter} alt="Hot-air balloons in a blue sky, after the studio name was removed" width="1366" height="911" />
      <img loading="lazy" src={balloonsBefore} alt="The same photo with a studio name across it" width="1366" height="911" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }} />
      <input type="range" min="0" max="100" value={at} aria-label="Slide between before and after" onInput={(e) => setAt(e.currentTarget.valueAsNumber)} />
      <div class="line" style={{ transform: `translateX(${at}%)` }}>
        <span><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5" /></svg></span>
      </div>
    </div>
  );
}

function VideoDemo() {
  const [clean, setClean] = useState(false);
  return (
    <>
      <div class="about">
        <h2>Videos keep their sound and size</h2>
        <p>This is one frame from a clip cleaned with this tool. Try 5 seconds of yours before you do the whole video.</p>
        <button type="button" onClick={() => setClean(!clean)}>{clean ? 'Show before' : 'Show after'}</button>
      </div>
      <div class="frame">
        <img loading="lazy" src={flowerAfter} alt="A red flower bud in a video frame" width="960" height="540" />
        <img loading="lazy" class={clean ? 'old gone' : 'old'} src={flowerBefore} alt={clean ? '' : 'The words Old Logo in the corner'} width="960" height="540" />
      </div>
    </>
  );
}
