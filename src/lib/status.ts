export type PostStatus = 'draft' | 'scheduled' | 'published';

/**
 * A post's status as readers experience it: a scheduled post is published from its time on,
 * whether or not the cron has caught up. Same rule as VISIBLE in posts.ts.
 */
export function effectiveStatus(
  post: { status: PostStatus; scheduled_for: string | null },
  now = new Date().toISOString(),
): PostStatus {
  return post.status === 'scheduled' && post.scheduled_for !== null && post.scheduled_for <= now
    ? 'published'
    : post.status;
}
