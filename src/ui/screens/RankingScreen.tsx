import { useEffect, useState } from 'react';
import { ACHIEVEMENTS } from '../../online/achievements';
import { api, type LeaderRow, useAccount } from '../../store/accountStore';
import { AccountBox } from '../components/AccountBox';
import { pct, won } from '../format';

// 랭킹·내 프로필·업적 (D-040). 온라인 게임(로그인 사용자)의 서버 전적이다. 컴퓨터 대전 기록은 통계 탭(이 브라우저)에 있다.

export function RankingScreen() {
  const me = useAccount((s) => s.user);
  const profile = useAccount((s) => s.profile);
  const refresh = useAccount((s) => s.refresh);
  const [rows, setRows] = useState<LeaderRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void refresh();
    api<{ users: LeaderRow[] }>('/leaderboard')
      .then((r) => setRows(r.users))
      .catch((e: unknown) => setErr((e as Error).message));
  }, [refresh]);

  const got = new Map((profile?.achievements ?? []).map((a) => [a.key, a.at]));

  return (
    <div className="stats">
      <section className="panel">
        <AccountBox />
      </section>
      <div className="stats-row">
        <section className="panel">
          <header className="panel-head">
            <h2>🏅 랭킹</h2>
            <span className="muted small">온라인 게임 · 다인원 Elo 레이팅</span>
          </header>
          {err && <p className="neg small">랭킹을 불러오지 못했습니다: {err}</p>}
          {rows && rows.length === 0 && <p className="muted">아직 기록이 없습니다. 로그인하고 온라인 게임을 해 보세요.</p>}
          {rows && rows.length > 0 && (
            <table className="period-table ranking">
              <thead>
                <tr>
                  <th>#</th>
                  <th>이름</th>
                  <th>레이팅</th>
                  <th>우승 / 게임</th>
                  <th>핸드 승률</th>
                  <th>칩 손익</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id} className={r.id === me?.id ? 'me' : ''}>
                    <td>{i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</td>
                    <td>{r.name}</td>
                    <td>
                      <b>{r.rating}</b>
                    </td>
                    <td>
                      {r.wins} / {r.matches}
                    </td>
                    <td>{pct(r.hands ? r.handsWon / r.hands : 0, 0)}</td>
                    <td className={r.net >= 0 ? 'pos' : 'neg'}>{r.net >= 0 ? `+${won(r.net)}` : `−${won(-r.net)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="panel">
          <header className="panel-head">
            <h2>업적</h2>
            <span className="muted small">{me ? `${got.size} / ${ACHIEVEMENTS.length}` : '로그인하면 기록됩니다'}</span>
          </header>
          {profile && (
            <div className="tiles small-tiles">
              <div className="tile">
                <div className="tile-label">레이팅</div>
                <div className="tile-value">{profile.rating}</div>
              </div>
              <div className="tile">
                <div className="tile-label">우승 / 게임</div>
                <div className="tile-value">
                  {profile.wins} / {profile.matches}
                </div>
              </div>
              <div className="tile">
                <div className="tile-label">최대 팟</div>
                <div className="tile-value">{won(profile.bestPot)}</div>
              </div>
            </div>
          )}
          <div className="ach-grid">
            {ACHIEVEMENTS.map((a) => {
              const at = got.get(a.key);
              return (
                <div key={a.key} className={`ach${at ? ' got' : ''}`} title={at ? `${new Date(at).toLocaleDateString('ko-KR')} 달성` : '아직'}>
                  <span className="ach-icon">{at ? a.icon : '🔒'}</span>
                  <div>
                    <b>{a.title}</b>
                    <div className="small muted">{a.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
