// Scrollers (page handlers): a record says how a turn moves the music.
//
//   { id, name, desc, kind, n, axis, smooth, ms }
//     id      short stable key (what a setting remembers)
//     name    shown in menus
//     desc    one sentence about how it behaves (at most DESC_MAX characters)
//     kind    'turns': a turn moves n staves out of the way   |   'leaves': a turn moves everything except the n staves it leaves behind
//     n       how many staves (kind 'turns' also allows 'all'); how many are on screen is not part of a scroller: the default (Settings > Music >
//             Opening) and each piece's own zoom decide that
//     axis    'v' (the default, also when missing): the music slides up and down   |   'h': whole screens slide in from the side
//     smooth  true: slide; false: jump
//     ms      milliseconds each staff takes to slide in
(function () {
  const DESC_MAX = 120;       // a description is a sentence or two, not an essay

  const STANDARD = [
    { id: 'full-page', name: 'Full Page', desc: 'Jumps between pages like paper.',              kind: 'turns',  n: 'all', smooth: false, ms: 250 },
    { id: 'smooth',    name: 'Smooth',    desc: 'Scrolls the last staff to the top.',           kind: 'leaves', n: 1,     smooth: true,  ms: 250 },
    { id: 'nibbles',   name: '1x1',       desc: 'Scrolls one staff at a time.',                 kind: 'turns',  n: 1,     smooth: true,  ms: 450 },
  ];

  // Staves a turn moves when `N` staves are actually on screen, where `ref` is the default number of staves on screen (the size a scroller's n is
  // measured against):
  //   turns, all    -> all N
  //   turns, n      -> n while N >= ref; with fewer staves on screen one fewer for each missing stave, but never below 1
  //                    ("turn 3" with a default of 5 is 2 of four, then 1 of whatever is left; zooming out again it climbs back to 3 and stays there)
  //   leaves, n     -> N minus the n staves left behind, where n is cut down to N - 1 so something always moves
  function advance(h, N, ref = 4) {
    N = Math.max(1, Math.floor(N) || 1);
    if (h.kind === 'leaves') return N - Math.min(h.n, N - 1);
    if (h.n === 'all') return N;
    return Math.min(N, N >= ref ? h.n : Math.max(1, h.n - (ref - N)));
  }

  // Scrollers saved before the staves-on-screen number moved out of them carry an m: "turns m of m" meant all.
  const fix = h => { if ('m' in h) { if (h.kind === 'turns' && h.n >= h.m) h.n = 'all'; delete h.m; } return h; };

  const list = s => Array.isArray(s.scrollers) && s.scrollers.length ? s.scrollers.map(fix) : STANDARD;
  const ensure = s => { if (!Array.isArray(s.scrollers) || !s.scrollers.length) s.scrollers = STANDARD.map(h => ({ ...h })); return s.scrollers; };   // (a private copy to change)
  const pick = (s, id, dflt) => { const l = list(s); return l.find(h => h.id === id) || l.find(h => h.id === dflt) || l[0]; };
  const newId = (l, name) => {
    const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'scroller';
    let id = base, i = 2;
    while (l.some(h => h.id === id)) id = base + '-' + i++;
    return id;
  };

  MB.pageHandlers = { DESC_MAX, STANDARD, advance, list, ensure, pick, newId };
})();
