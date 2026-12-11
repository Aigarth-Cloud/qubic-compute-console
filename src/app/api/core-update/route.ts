import { NextResponse } from 'next/server';

const REPO = 'Aigarth-Cloud/qubic-compute-console';
const sha = process.env.NEXT_PUBLIC_QRC_BUILD_SHA ?? '';

export async function GET() {
  if (process.env.QRC_SURFACE === 'advanced' || process.env.QRC_SURFACE === 'reastudio') return new NextResponse(null, { status: 404 });
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/commits/main`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'qubic-rental-core' },
      next: { revalidate: 900 },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error('GitHub check failed');
    const commit: unknown = await response.json();
    const latest = typeof commit === 'object' && commit !== null && 'sha' in commit && typeof commit.sha === 'string' && /^[a-f0-9]{40}$/.test(commit.sha) ? commit.sha : null;
    if (!latest) throw new Error('GitHub response is invalid');
    // A SHA mismatch alone is not enough: a custom local build may be ahead or diverged.
    let available = false;
    if (/^[a-f0-9]{40}$/.test(sha) && sha !== latest) {
      const comparison = await fetch(`https://api.github.com/repos/${REPO}/compare/${sha}...${latest}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'qubic-rental-core' },
        next: { revalidate: 900 },
        signal: AbortSignal.timeout(6000),
      });
      if (comparison.ok) {
        const result: unknown = await comparison.json();
        available = typeof result === 'object' && result !== null && 'status' in result && result.status === 'ahead';
      }
    }
    return NextResponse.json({ available, current: sha || null, latest, downloadUrl: `https://github.com/${REPO}/archive/${latest}.zip`, commitsUrl: `https://github.com/${REPO}/commits/main` }, { headers: { 'Cache-Control': 'private, max-age=900' } });
  } catch {
    return NextResponse.json({ available: false, current: sha || null, latest: null, downloadUrl: null, commitsUrl: `https://github.com/${REPO}/commits/main` }, { headers: { 'Cache-Control': 'private, max-age=300' } });
  }
}
