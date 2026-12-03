import type { OwedPosts, Turn } from '@/lib/role';

type Post = 'bz' | 'price';

const POST_LABEL: Record<Post, string> = {
  bz: 'Mark BugZero checklist posted',
  price: 'Mark price increase posted',
};

export function TurnCell({
  turn,
  owed,
  onMarkPosted,
}: {
  turn: Turn;
  owed?: OwedPosts;
  onMarkPosted?: (which: Post) => void;
}) {
  if (turn === 'me') {
    const posts: { key: Post; text: string }[] = [];
    if (owed?.bz) posts.push({ key: 'bz', text: 'BZ' });
    if (owed?.price)
      posts.push({ key: 'price', text: owed.bz ? '$' : '$ increase' });
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <span className="size-2 rounded-full bg-blue-500" />
        You
        {posts.length > 0 && (
          <span className="font-normal">
            {' · post '}
            {posts.map((p, i) => (
              <span key={p.key}>
                {i > 0 && ', '}
                <button
                  type="button"
                  onClick={() => onMarkPosted?.(p.key)}
                  aria-label={POST_LABEL[p.key]}
                  title={POST_LABEL[p.key]}
                  className="font-semibold underline-offset-2 hover:underline"
                >
                  {p.text}
                </button>
              </span>
            ))}
          </span>
        )}
      </span>
    );
  }
  if (turn === 'author') {
    return <span className="text-sm text-muted-foreground">Author</span>;
  }
  if (turn === 'merge') {
    return <span className="text-sm text-muted-foreground">Merge</span>;
  }
  return <span className="text-sm text-muted-foreground">—</span>;
}
