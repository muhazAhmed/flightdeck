import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { cn } from '@/lib/cn';

interface PromptBoxProps {
  onSend: (text: string) => void;
  onStop: () => void;
  running: boolean;
  disabled?: boolean;
}

const MAX_HEIGHT = 200;

export function PromptBox({ onSend, onStop, running, disabled = false }: PromptBoxProps) {
  const [value, setValue] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);

  // Collapse first so scrollHeight reports the content's height, not the previous (larger) box.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [value]);

  const canSend = !disabled && value.trim().length > 0;

  function submit() {
    const text = value.trim();
    if (!text || disabled || running) return;
    onSend(text);
    setValue('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing: Enter confirms an IME candidate and must not send.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <div
      className={cn(
        'flex items-end gap-2 rounded-card border border-border-default bg-surface-1 p-2 shadow-card',
        'transition-colors duration-(--duration-fast) focus-within:border-accent-bright'
      )}
    >
      <textarea
        ref={field}
        value={value}
        rows={1}
        disabled={disabled}
        placeholder="Message Claude"
        aria-label="Message"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        className="max-h-[200px] min-h-8 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1.5 text-[14px] leading-5 text-text-primary placeholder:text-text-muted focus:outline-none disabled:opacity-50"
      />
      {running ? (
        <button
          type="button"
          onClick={onStop}
          aria-label="Stop"
          className="flex size-8 shrink-0 items-center justify-center rounded-control border border-border-default bg-surface-2 text-text-primary transition-colors duration-(--duration-fast) hover:bg-surface-3"
        >
          <Square className="size-3.5 fill-current" />
        </button>
      ) : (
        <button
          type="button"
          onClick={submit}
          disabled={!canSend}
          aria-label="Send"
          className="flex size-8 shrink-0 items-center justify-center rounded-control bg-accent text-[var(--accent-fg)] transition-colors duration-(--duration-fast) hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-40"
        >
          <ArrowUp className="size-4" />
        </button>
      )}
    </div>
  );
}
