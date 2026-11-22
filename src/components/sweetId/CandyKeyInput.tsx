// Typing or pasting the 12 Candy Key words. Shows only a neutral word count
// and flags typos (words that aren't on the public word list). It never hints
// whether the words are the right key. Pasting "Copy all 12 words" works.
import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { candyKeyTokens, candyWordSet, CANDY_KEY_WORDS } from '../../lib/sweetId/candyKey';

export function CandyKeyInput({ value, onChange, onWords }: {
  value: string;
  onChange: (v: string) => void;
  /** the 12 words once they're all valid, else null */
  onWords: (words: string[] | null) => void;
}) {
  const [list, setList] = useState<Set<string> | null>(null);
  useEffect(() => {
    candyWordSet().then(setList);
  }, []);

  const tokens = candyKeyTokens(value);
  const unknown = list ? tokens.filter((t) => !list.has(t)) : [];
  // A word still being typed (no space after it yet) isn't marked red.
  const typingLast = value.length > 0 && !/[\s,;]$/.test(value);
  const lastToken = tokens[tokens.length - 1];
  const shownUnknown = typingLast && list && lastToken && !list.has(lastToken) ? unknown.slice(0, -1) : unknown;
  const valid = !!list && tokens.length === CANDY_KEY_WORDS && unknown.length === 0;

  useEffect(() => {
    onWords(valid ? tokens : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valid, value]);

  return (
    <div>
      <label className="block text-sm font-medium mb-2 text-th-ink-soft">Candy Key (12 words)</label>
      <div className="relative">
        <KeyRound className="absolute left-3 top-3 w-5 h-5 text-th-ink-faint" />
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={3}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="word word word …"
          className={`w-full pl-10 pr-10 py-3 border-2 rounded-xl outline-none bg-th-input text-th-ink placeholder:text-th-ink-faint resize-none ${
            shownUnknown.length ? 'border-red-500' : 'border-th-border'
          }`}
        />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
        {/* Only a neutral count: nothing here hints whether the words are the right key. */}
        <span className={tokens.length > CANDY_KEY_WORDS ? 'text-red-600' : 'text-th-ink-faint'}>
          {tokens.length} of {CANDY_KEY_WORDS} words
        </span>
        {shownUnknown.length > 0 && (
          <>
            <span className="text-red-600">· not Candy Key words:</span>
            {shownUnknown.slice(0, 6).map((w, i) => (
              <span key={i} className="px-1.5 py-0.5 rounded-md bg-red-500/10 text-red-600 font-medium">{w}</span>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
