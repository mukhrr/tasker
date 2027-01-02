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
  scope,
}: {
  turn: Turn;
  owed?: OwedPosts;
  onMarkPosted?: (which: Post) => void;
  /** What a closed group's turn is about, like "2 PRs". */
  scope?: string;
}) {
  const about = scope && (
    <span className="font-normal text-muted-foreground"> · {scope}</span>
  );
  if (turn === 'me') {
    const posts: { key: Post; text: string }[] = [];
    if (owed?.bz) posts.push({ key: 'bz', text: 'BZ' });
    if (owed?.price)
      posts.push({ key: 'price', text: owed.bz ? '$' : '$ increase' });
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <span className="size-2 rounded-full bg-blue-500" />
        <span>
          You
          {about}
        </span>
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
    return <span className="text-sm text-muted-foreground">Author{about}</span>;
  }
  if (turn === 'merge') {
    return <span className="text-sm text-muted-foreground">Merge{about}</span>;
  }
  return <span className="text-sm text-muted-foreground">—</span>;
}
