// Showing a new Candy Key and checking it was written down: the 12 words
// (with "Copy all"), then 3 random words retyped with red/green feedback.
// Used by activation and by "Make a new Candy Key".
import { useMemo, useState } from 'react';
import { AlertCircle, Check, CheckCircle, Copy, KeyRound } from 'lucide-react';
import { CANDY_KEY_WORDS } from '../../lib/sweetId/candyKey';

const CANDY_COLOURS = ['bg-pink-100', 'bg-amber-100', 'bg-sky-100', 'bg-lime-100', 'bg-violet-100', 'bg-rose-100'];
const primary = 'w-full py-3 px-4 font-medium rounded-xl disabled:opacity-50 bg-gradient-to-r from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine';

export function CandyKeySteps({ words, actionLabel, busy, onConfirmed, onCopyError }: {
  words: string[];
  /** button text on the check screen, e.g. "Activate" */
  actionLabel: string;
  busy: boolean;
  onConfirmed: () => void;
  onCopyError?: () => void;
}) {
  const [step, setStep] = useState<'words' | 'confirm'>('words');
  const [wroteDown, setWroteDown] = useState(false);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [touched, setTouched] = useState<boolean[]>([false, false, false]);
  const [copied, setCopied] = useState(false);

  // Three different random positions to retype (same ones while these words are shown).
  const checks = useMemo(() => {
    if (words.length !== CANDY_KEY_WORDS) return [];
    const pos = new Set<number>();
    while (pos.size < 3) pos.add(Math.floor(Math.random() * CANDY_KEY_WORDS));
    return [...pos].sort((a, b) => a - b);
  }, [words]);

  const confirmOk = checks.length === 3 && checks.every((pos, i) => answers[i].trim().toLowerCase() === words[pos]);

  /** right = exact; wrong = can't become the word any more (or left unfinished);
   * typing = still on its way (neutral, so it doesn't flash red mid-word). */
  function boxState(i: number): 'empty' | 'typing' | 'wrong' | 'right' {
    const typed = answers[i].trim().toLowerCase();
    const want = words[checks[i]] ?? '';
    if (!typed) return 'empty';
    if (typed === want) return 'right';
    if (!want.startsWith(typed) || touched[i]) return 'wrong';
    return 'typing';
  }

  async function copyWords() {
    const text = words.map((w, i) => `${i + 1}. ${w}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      // Best effort: replace the words in the clipboard after a minute.
      window.setTimeout(() => {
        navigator.clipboard.writeText(' ').catch(() => {});
      }, 60_000);
    } catch {
      onCopyError?.();
    }
  }

  if (step === 'words') {
    return (
      <>
        <Header title="Your Candy Key" />
        <p className="text-sm text-th-ink-soft text-center">
          Write these 12 words on paper, in order, and keep them somewhere safe. They’re shown <b>only now</b>. Sweet never stores them, so nobody can give them back to you.
        </p>
        <ol className="grid grid-cols-3 gap-2">
          {words.map((w, i) => (
            <li key={i} className={`rounded-xl px-2 py-2 text-center text-sm font-semibold text-gray-800 ${CANDY_COLOURS[i % CANDY_COLOURS.length]}`}>
              <span className="block text-[10px] font-normal opacity-60">{i + 1}</span>{w}
            </li>
          ))}
        </ol>
        <button type="button" onClick={copyWords} className="w-full py-2 rounded-xl text-sm font-medium bg-th-secondary text-th-ink flex items-center justify-center gap-2">
          {copied ? <><Check className="w-4 h-4 text-green-500" /> Copied all 12 words</> : <><Copy className="w-4 h-4" /> Copy all 12 words</>}
        </button>
        <p className="text-xs text-th-ink-faint text-center">
          {copied
            ? 'Paste them somewhere private now. Sweet clears your clipboard in 60 seconds, but some keyboards keep their own clipboard history: delete it there too.'
            : 'Paper is safest. Screenshots usually get backed up to the cloud (Google Photos, Mi Cloud), so avoid them.'}
        </p>
        <p className="text-[10px] text-th-ink-faint text-center opacity-70">Words from the EFF word list (CC BY 3.0, eff.org/dice)</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={wroteDown} onChange={(e) => setWroteDown(e.target.checked)} className="w-4 h-4" />
          I wrote all 12 words down
        </label>
        <button className={primary} disabled={!wroteDown} onClick={() => setStep('confirm')}>Next</button>
        {!wroteDown && <p className="text-xs text-center text-th-ink-faint">Tick the box once the words are written down.</p>}
      </>
    );
  }

  return (
    <>
      <Header title="Quick check" />
      <p className="text-sm text-th-ink-soft text-center">Type these words from your paper:</p>
      {checks.map((pos, i) => {
        const state = boxState(i);
        return (
          <div key={pos}>
            <label className="block text-sm font-medium mb-1 text-th-ink-soft">Word #{pos + 1}</label>
            <div className="relative">
              <input
                value={answers[i]}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => setAnswers((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
                onBlur={() => setTouched((t) => t.map((v, j) => (j === i ? true : v)))}
                className={`w-full pl-4 pr-10 py-3 border-2 rounded-xl outline-none bg-th-input text-th-ink ${
                  state === 'wrong' ? 'border-red-500' : state === 'right' ? 'border-green-500' : 'border-th-border'
                }`}
              />
              {state === 'right' && <CheckCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-green-500" />}
              {state === 'wrong' && <AlertCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-red-500" />}
            </div>
            {state === 'wrong' && <p className="mt-1 text-xs text-red-600">That isn’t word #{pos + 1}. Check your paper.</p>}
          </div>
        );
      })}
      <button className={primary} disabled={!confirmOk || busy} onClick={onConfirmed}>{actionLabel}</button>
      {!confirmOk && (
        <p className="text-xs text-center text-th-ink-faint">
          {checks.some((_, i) => boxState(i) === 'wrong')
            ? 'Fix the word in the red box to continue.'
            : `${actionLabel} unlocks when all 3 words are correct.`}
        </p>
      )}
      <button className="w-full text-sm text-th-ink-soft" onClick={() => setStep('words')}>Show the words again</button>
    </>
  );
}

function Header({ title }: { title: string }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className="p-4 rounded-[24px] bg-th-card border border-th-border shadow-lg"><KeyRound className="w-8 h-8 text-th-primary" /></div>
      <h2 className="text-xl font-extrabold tracking-tight">{title}</h2>
    </div>
  );
}
