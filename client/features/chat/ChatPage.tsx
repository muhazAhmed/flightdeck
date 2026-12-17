import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { detailOf, messageOf } from '@/lib/http';
import { Button } from '@/shared/ui/Button';
import { PageHeader } from '@/shared/ui/PageHeader';
import { chatsApi } from './api';
import { Markdown } from './Markdown';
import { PromptBox } from './PromptBox';
import { ToolCard } from './ToolCard';
import { useChatStream } from './useChatStream';

const SELF_PROJECT_ID = '@flightdeck';

/** Within this many pixels of the bottom counts as "following" the stream. */
const FOLLOW_SLACK = 80;

export function ChatPage() {
  const [chatId, setChatId] = useState<string | null>(null);
  const stream = useChatStream(chatId);
  const { blocks, running, error, send, stop, hydrate } = stream;

  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  const fail = useCallback((e: unknown) => {
    toast.error(messageOf(e), { description: detailOf(e) });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const chats = await chatsApi.list(SELF_PROJECT_ID);
        const latest = [...chats].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        const chat = latest ?? (await chatsApi.create(SELF_PROJECT_ID, 'Flight Deck'));
        if (cancelled) return;
        setChatId(chat.id);
        if (latest) hydrate(await chatsApi.history(chat.id));
      } catch (e) {
        if (!cancelled) fail(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fail, hydrate]);

  async function newChat() {
    try {
      const chat = await chatsApi.create(SELF_PROJECT_ID, 'Flight Deck');
      following.current = true;
      setChatId(chat.id);
    } catch (e) {
      fail(e);
    }
  }

  // Stick to the bottom while streaming, but never yank the reader back once they scroll up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [blocks, error]);

  function onScroll() {
    const el = scroller.current;
    if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_SLACK;
  }

  function onSend(text: string) {
    following.current = true;
    void send(text);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg-base">
      <PageHeader title="Chat" subtitle="A Claude session in Flight Deck's own repository.">
        <Button onClick={() => void newChat()} disabled={running}>
          New chat
        </Button>
      </PageHeader>

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
        {blocks.length === 0 && !error ? (
          <div className="flex h-full items-center justify-center px-10">
            <p className="text-[13px] text-text-muted">Ask about this codebase, or have Claude change it.</p>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-[65ch] flex-col gap-6 px-10 pb-8">
            {blocks.map((block) => {
              if (block.kind === 'prompt') {
                return (
                  <div key={block.id} className="flex justify-end">
                    <p className="max-w-[85%] rounded-card bg-surface-2 px-3.5 py-2 text-[14px] whitespace-pre-wrap text-text-primary">
                      {block.text}
                    </p>
                  </div>
                );
              }
              if (block.kind === 'tool') return <ToolCard key={block.id} tool={block.tool} />;
              return (
                <div key={block.id} className="text-[14px] text-text-primary">
                  <Markdown>{block.text}</Markdown>
                </div>
              );
            })}

            {error ? (
              <div role="alert" className="rounded-card border border-danger/40 bg-surface-1 px-3.5 py-3">
                <p className="text-[13px] font-medium text-danger">{error.message}</p>
                {error.detail ? (
                  <pre className="mt-2 max-h-48 overflow-auto font-mono text-[12px] whitespace-pre-wrap text-text-secondary">
                    {error.detail}
                  </pre>
                ) : null}
                <Button
                  size="sm"
                  className="mt-2"
                  onClick={() => void navigator.clipboard.writeText([error.message, error.detail].filter(Boolean).join('\n\n'))}
                >
                  Copy
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="px-10 pt-2 pb-6">
        <div className="mx-auto w-full max-w-[65ch]">
          <PromptBox onSend={onSend} onStop={stop} running={running} disabled={!chatId} />
        </div>
      </div>
    </div>
  );
}
