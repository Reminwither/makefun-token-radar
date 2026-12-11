// Token Launch Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders one static page: a compact hero with a top-8 chart, a formula strip, a stats strip, search /
// category / chain / sort / watchlist controls, the ranked table, a methodology section, and a
// per-protocol detail panel. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA || !DATA.rows) {
    app.textContent = 'No radar data was found beside this page.';
    return;
  }

  var state = { q: '', category: 'all', chain: 'all', sort: 'implied', dir: 'desc', watchlistOnly: false, selected: null };
  var params = new URLSearchParams(window.location.search);
  if (params.get('q')) state.q = params.get('q');
  if (params.get('category')) state.category = params.get('category');
  if (params.get('chain')) state.chain = params.get('chain');
  if (params.get('sort')) state.sort = params.get('sort');
  if (params.get('dir') === 'asc') state.dir = 'asc';
  if (params.get('watchlist') === '1') state.watchlistOnly = true;
  if (params.get('slug')) state.selected = params.get('slug');

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 730) return (d / 365).toFixed(1) + 'y';
    return Math.round(d) + 'd';
  }
  function fmtMult(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return Number(n).toFixed(3) + 'x';
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function shortName(s) {
    return s.length > 17 ? s.slice(0, 16) + '\u2026' : s;
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }
  function append(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { append(node, c); }); return; }
    if (typeof child === 'string' || typeof child === 'number') { node.appendChild(document.createTextNode(String(child))); return; }
    node.appendChild(child);
  }

  var categories = [];
  var catSeen = {};
  DATA.rows.forEach(function (r) {
    var c = r.category || 'Other';
    if (!catSeen[c]) { catSeen[c] = 1; categories.push(c); }
  });
  categories.sort();
  var chainCounts = {};
  DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { chainCounts[c] = (chainCounts[c] || 0) + 1; }); });
  var chainList = Object.keys(chainCounts).sort(function (a, b) { return chainCounts[b] - chainCounts[a] || a.localeCompare(b); });

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var dir = state.dir === 'asc' ? 1 : -1;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (state.sort === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (state.sort === 'change') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (state.sort === 'age') { av = a.age_days === null ? -Infinity : a.age_days; bv = b.age_days === null ? -Infinity : b.age_days; }
      else if (state.sort === 'multiple') { av = a.implied_multiple; bv = b.implied_multiple; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av !== bv) return dir * (av - bv);
      return a.rank - b.rank;
    });
  }
  function chainLabel(chains) {
    if (!chains || chains.length === 0) return 'unnamed';
    if (chains.length <= 2) return chains.join(', ');
    return chains[0] + ', ' + chains[1] + ' +' + (chains.length - 2);
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' },
        el('span', { class: 'mark', 'aria-hidden': 'true' }),
        el('div', null,
          el('div', { class: 'brand-name', text: 'Token Launch Radar' }),
          el('div', { class: 'brand-sub', text: 'pre-token protocols · peer-multiple v3' })
        )
      ),
      el('div', { class: 'top-meta' },
        el('span', null, 'as of ', el('b', { text: DATA.as_of })),
        el('span', null, 'model ', el('b', { text: DATA.model.version })),
        el('span', null, el('b', { text: String(DATA.stats.ranked) }), ' ranked')
      )
    );
  }

  function topChart() {
    var top = DATA.rows.slice(0, 8);
    var max = 1;
    top.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    var W = 360;
    var rowH = 14;
    var H = top.length * rowH + 4;
    var parts = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Top 8 protocols by implied value">'];
    top.forEach(function (r, i) {
      var y = 3 + i * rowH;
      var bw = Math.max(2, Math.round((r.implied_value_usd / max) * 148));
      parts.push('<text x="0" y="' + (y + 9) + '" class="ct-name">' + esc(shortName(r.name)) + '</text>');
      parts.push('<rect x="126" y="' + (y + 2) + '" width="148" height="7" rx="2" class="ct-track"></rect>');
      parts.push('<rect x="126" y="' + (y + 2) + '" width="' + bw + '" height="7" rx="2" class="ct-bar"></rect>');
      parts.push('<text x="' + W + '" y="' + (y + 9) + '" class="ct-val" text-anchor="end">' + esc(fmtUsd(r.implied_value_usd)) + '</text>');
    });
    parts.push('</svg>');
    var box = el('div', { class: 'chart' });
    box.innerHTML = parts.join('');
    return box;
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', { class: 'lede-copy' },
        el('div', { class: 'kicker', text: 'The watchlist is the floor, not the ceiling' }),
        el('h1', { text: DATA.stats.ranked + ' protocols with no token on record, ranked by what a token could be worth' }),
        el('p', { text: 'Only genuine pre-token protocols appear here: wrapped, staked and bridged products, exchange fronts, versioned duplicates and cross-chain bridge fronts are set aside first. The rank multiplies TVL by a shrunk peer multiple, a tokenisation-propensity discount, damped momentum, smooth maturity and breadth.' })
      ),
      topChart()
    );
  }

  function formulaStrip() {
    var m = DATA.methodology || {};
    return el('div', { class: 'formula' },
      el('span', { class: 'formula-eq', text: 'implied = TVL x peer multiple (shrunk) x tokenisation propensity x momentum x maturity x breadth' }),
      el('span', { class: 'formula-meta' },
        'global multiple ', el('b', { text: fmtMult(m.global_multiple) }),
        ' · ', el('b', { text: String(m.tokenised_peers) }), ' tokenised peers'
      )
    );
  }

  function stat(label, value, note) {
    return el('div', { class: 'stat' },
      el('span', { text: label }),
      el('b', { text: String(value) }),
      el('small', { text: note })
    );
  }
  function stats() {
    var s = DATA.stats;
    return el('section', { class: 'stats', 'aria-label': 'Board statistics' },
      stat('Protocols ranked', s.ranked, s.categories + ' categories'),
      stat('Watchlist covered', s.watchlist_covered + ' / ' + s.watchlist_size, 'every slug on the floor'),
      stat('Median implied value', fmtUsd(s.median_implied_usd), 'half the board sits below this'),
      stat('Median category multiple', fmtMult(s.median_category_multiple), s.tokenised_peers + ' tokenised peers')
    );
  }

  function controls() {
    var search = el('input', { type: 'search', id: 'q', value: state.q, placeholder: 'Search name, slug or chain', 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; commit(); });

    var cat = el('select', { id: 'category', 'aria-label': 'Filter by category' });
    cat.appendChild(el('option', { value: 'all', text: 'All categories' }));
    categories.forEach(function (c) {
      var o = el('option', { value: c, text: c });
      if (c === state.category) o.selected = true;
      cat.appendChild(o);
    });
    cat.addEventListener('change', function () { state.category = cat.value; commit(); });

    var chain = el('select', { id: 'chain', 'aria-label': 'Filter by chain' });
    chain.appendChild(el('option', { value: 'all', text: 'All chains' }));
    chainList.forEach(function (c) {
      var o = el('option', { value: c, text: c });
      if (c === state.chain) o.selected = true;
      chain.appendChild(o);
    });
    chain.addEventListener('change', function () { state.chain = chain.value; commit(); });

    var sort = el('select', { id: 'sort', 'aria-label': 'Sort the board' });
    [['implied', 'Implied value'], ['tvl', 'TVL'], ['change', '7-day change'], ['age', 'Age'], ['multiple', 'Implied / TVL']].forEach(function (p) {
      var o = el('option', { value: p[0], text: p[1] });
      if (p[0] === state.sort) o.selected = true;
      sort.appendChild(o);
    });
    sort.addEventListener('change', function () { state.sort = sort.value; commit(); });

    var watch = el('input', { type: 'checkbox', id: 'watchlist' });
    watch.checked = state.watchlistOnly;
    watch.addEventListener('change', function () { state.watchlistOnly = watch.checked; commit(); });

    var dirBtn = el('button', { class: 'dir-button', type: 'button', 'aria-label': 'Toggle sort direction', onclick: function () { state.dir = state.dir === 'asc' ? 'desc' : 'asc'; commit(); } },
      state.dir === 'asc' ? '\u2191 Ascending' : '\u2193 Descending'
    );

    return el('section', { class: 'controls', 'aria-label': 'Filters' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), cat),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chain),
      el('div', { class: 'field' }, el('label', { for: 'sort', text: 'Sort by' }), sort),
      el('div', { class: 'field check' }, el('label', { class: 'inline', for: 'watchlist' }, watch, ' Watchlist only')),
      dirBtn,
      el('span', { class: 'count' }, el('b', { text: String(visibleRows().length) }), ' of ' + DATA.stats.ranked + ' ranked')
    );
  }

  function sortTh(key, label) {
    var active = state.sort === key;
    return el('th', { class: 'r', scope: 'col' },
      el('button', { type: 'button', onclick: function () { state.sort = key; commit(); } },
        label,
        active ? el('span', { class: 'arrow', text: state.dir === 'asc' ? '\u2191' : '\u2193' }) : null
      )
    );
  }

  function row(r, max) {
    var pct = Math.max(2, Math.round((r.implied_value_usd / max) * 100));
    var changeClass = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
    var tr = el('tr', { tabindex: '0', 'data-selected': state.selected === r.slug ? 'true' : 'false', 'aria-label': 'Open ' + r.name },
      el('td', { class: 'r' }, el('span', { class: 'rank', text: '#' + r.rank })),
      el('td', null, el('div', { class: 'protocol' },
        el('span', { class: 'pname' },
          el('span', { class: 'pn-text', text: r.name }),
          r.watchlist ? el('span', { class: 'pill', text: 'watchlist' }) : null
        ),
        el('span', { class: 'pslug', text: r.slug })
      )),
      el('td', { class: 'cat', text: r.category || 'Other' }),
      el('td', { class: 'chains', text: chainLabel(r.chains) }),
      el('td', { class: 'num r', text: fmtUsd(r.tvl_usd) }),
      el('td', { class: 'num r ' + changeClass, text: fmtPct(r.change_7d) }),
      el('td', null, el('div', { class: 'implied' },
        el('span', { class: 'val', text: fmtUsd(r.implied_value_usd) }),
        el('span', { class: 'mini', 'aria-hidden': 'true' }, el('i', { style: 'width:' + pct + '%' }))
      )),
      el('td', { class: 'num r' }, el('span', { class: 'mult', text: fmtMult(r.implied_multiple) }))
    );
    tr.addEventListener('click', function () { openDetail(r.slug); });
    tr.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); }
    });
    return tr;
  }

  function board() {
    var list = sortedRows(visibleRows());
    if (list.length === 0) {
      return el('section', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches those filters' }),
        el('p', { text: 'Clear the search or choose another category or chain to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchlistOnly = false; commit(); } })
      ));
    }
    var max = list.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);
    var tbody = el('tbody');
    list.forEach(function (r) { tbody.appendChild(row(r, max)); });

    var table = el('table', { 'aria-label': 'Pre-token protocols ranked by implied value' },
      el('colgroup', null,
        el('col', { style: 'width:6%' }), el('col', { style: 'width:23%' }), el('col', { style: 'width:12%' }),
        el('col', { style: 'width:13%' }), el('col', { style: 'width:11%' }), el('col', { style: 'width:9%' }),
        el('col', { style: 'width:15%' }), el('col', { style: 'width:11%' })
      ),
      el('thead', null, el('tr', null,
        el('th', { class: 'r', scope: 'col', text: 'Rank' }),
        el('th', { scope: 'col', text: 'Protocol' }),
        el('th', { scope: 'col', text: 'Category' }),
        el('th', { scope: 'col', text: 'Chains' }),
        sortTh('tvl', 'TVL'),
        sortTh('change', '7-day'),
        sortTh('implied', 'Implied value'),
        el('th', { class: 'r', scope: 'col', text: 'Implied / TVL' })
      )),
      tbody
    );

    return el('section', { class: 'panel', id: 'board' },
      el('div', { class: 'table-wrap' }, table),
      el('div', { class: 'table-foot' },
        el('span', null, el('b', { text: String(list.length) }), ' rows shown · ', el('b', { text: String(DATA.stats.watchlist_covered) }), ' / ' + DATA.stats.watchlist_size + ' watchlist protocols covered'),
        el('span', { text: 'A protocol whose token already trades is excluded from the rank and used only to set peer multiples.' })
      )
    );
  }

  function dstat(label, value, cls) {
    return el('div', { class: 'dstat' }, el('span', { text: label }), el('b', { class: cls || '', text: String(value) }));
  }

  function methodology() {
    var m = DATA.methodology;
    if (!m) return null;
    var bullets = [
      'Peer multiple: winsorise every market-cap-to-TVL ratio to [0.005, 1.0], then shrink each category median toward the global median with a prior of four peers.',
      'Propensity: shrink each category\u2019s token rate toward the global rate with a prior of eight protocols, divide by the global rate, and clamp to [0.35, 1.10].',
      'Momentum and maturity: damp the 7-day change by TVL depth, and smooth age from 0.80x toward 1.10x with a 730-day time constant.',
      'Breadth: add up to 8% for chain count, scaled by ln(chains)/ln(16). Traded tokens are peers only, never ranked.'
    ];
    var exBody = el('tbody');
    m.exclusions.forEach(function (e) {
      exBody.appendChild(el('tr', null, el('td', { text: e.label }), el('td', { class: 'r', text: String(e.count) })));
    });
    var exTable = el('table', { class: 'mini-table' },
      el('thead', null, el('tr', null, el('th', { text: 'Set aside' }), el('th', { class: 'r', text: 'Count' }))),
      exBody
    );
    var pBody = el('tbody');
    m.peer_table.forEach(function (p) {
      pBody.appendChild(el('tr', null,
        el('td', { text: p.category }),
        el('td', { class: 'r', text: String(p.peers) }),
        el('td', { class: 'r', text: p.median === null ? '\u2014' : fmtMult(p.median) }),
        el('td', { class: 'r', text: fmtMult(p.multiple) }),
        el('td', { class: 'r', text: p.tokenised + '/' + p.total }),
        el('td', { class: 'r', text: fmtMult(p.propensity) })
      ));
    });
    var pTable = el('table', { class: 'mini-table' },
      el('thead', null, el('tr', null,
        el('th', { text: 'Category' }), el('th', { class: 'r', text: 'Peers' }), el('th', { class: 'r', text: 'Raw median' }),
        el('th', { class: 'r', text: 'Shrunk' }), el('th', { class: 'r', text: 'Tokenised' }), el('th', { class: 'r', text: 'Propensity' })
      )),
      pBody
    );
    return el('section', { class: 'panel methodology', id: 'methodology' },
      el('div', { class: 'method-head' },
        el('h2', { text: 'Methodology' }),
        el('p', { class: 'sub', text: 'Every number below is derived from the snapshot; no external data is used.' })
      ),
      el('ul', { class: 'method-bullets' }, bullets.map(function (b) { return el('li', null, b); })),
      el('div', { class: 'method-grid' },
        el('div', null, el('h3', { text: 'Exclusion ledger' }), exTable),
        el('div', null, el('h3', { text: 'Peer table · board categories' }), pTable)
      )
    );
  }

  function detailPanel() {
    if (!state.selected) return null;
    var r = null;
    var idx = -1;
    for (var i = 0; i < DATA.rows.length; i++) {
      if (DATA.rows[i].slug === state.selected) { r = DATA.rows[i]; idx = i; break; }
    }
    if (!r) return null;

    var prev = idx > 0 ? DATA.rows[idx - 1] : null;
    var next = idx >= 0 && idx < DATA.rows.length - 1 ? DATA.rows[idx + 1] : null;
    var neighbour = null;
    if (prev && next) {
      neighbour = el('div', { class: 'neighbour', text: 'Between #' + prev.rank + ' ' + prev.name + ' (' + fmtUsd(prev.implied_value_usd) + ') and #' + next.rank + ' ' + next.name + ' (' + fmtUsd(next.implied_value_usd) + ')' });
    } else if (next) {
      neighbour = el('div', { class: 'neighbour', text: 'Ahead of #' + next.rank + ' ' + next.name + ' (' + fmtUsd(next.implied_value_usd) + ') - nothing ranks above it' });
    } else if (prev) {
      neighbour = el('div', { class: 'neighbour', text: 'Behind #' + prev.rank + ' ' + prev.name + ' (' + fmtUsd(prev.implied_value_usd) + ') - nothing ranks below it' });
    }

    var close = el('button', { class: 'close', type: 'button', text: 'Close', onclick: closeDetail });
    var head = el('div', { class: 'detail-head' },
      el('div', null,
        el('div', { class: 'rankline', text: 'Rank #' + r.rank + ' of ' + DATA.stats.ranked + (r.watchlist ? ' · watchlist' : '') }),
        el('h2', { text: r.name }),
        el('div', { class: 'sub', text: (r.category || 'Other') + ' · ' + chainLabel(r.chains) + ' · records no token' })
      ),
      close
    );

    var dstats = el('div', { class: 'dstats' },
      dstat('TVL', fmtUsd(r.tvl_usd)),
      dstat('7-day change', fmtPct(r.change_7d), r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg')),
      dstat('Age since listing', fmtAge(r.age_days)),
      dstat('Peer multiple', fmtMult(r.peer_multiple)),
      dstat('Tokenisation propensity', fmtMult(r.propensity_factor) + ' · ' + r.category_tokenised + '/' + r.category_total),
      dstat('Implied value', fmtUsd(r.implied_value_usd)),
      dstat('Implied / TVL', fmtMult(r.implied_multiple))
    );
    var equation = el('div', { class: 'equation' },
      'TVL ' + fmtUsd(r.tvl_usd) + ' × peer ' + fmtMult(r.peer_multiple) + ' × propensity ' + fmtMult(r.propensity_factor) +
      ' × momentum ' + fmtMult(r.momentum_factor) + ' × maturity ' + fmtMult(r.maturity_factor) +
      ' × breadth ' + fmtMult(r.chain_factor) + ' = ' + fmtUsd(r.implied_value_usd)
    );
    var why = el('ul', { class: 'why' });
    (r.why || []).forEach(function (w) { why.appendChild(el('li', null, w)); });

    var steps = el('ol', { class: 'steps' });
    (r.farm_steps || []).forEach(function (s) {
      var at = s.indexOf(' Cost: ');
      var action = at >= 0 ? s.slice(0, at) : s;
      var cost = at >= 0 ? s.slice(at + 1) : '';
      steps.appendChild(el('li', null,
        el('div', null,
          el('span', { class: 'action', text: action }),
          cost ? el('span', { class: 'cost', text: cost }) : null
        )
      ));
    });

    return el('aside', { class: 'detail', id: 'detail', tabindex: '-1', 'aria-label': 'Detail for ' + r.name },
      head,
      neighbour,
      el('section', { class: 'dsection' },
        el('h3', { text: 'Why this rank' }),
        dstats,
        equation,
        el('div', { style: 'margin-top:12px' }, why)
      ),
      el('section', { class: 'dsection' },
        el('h3', { text: 'Farm plan · 5 steps' }),
        el('div', { class: 'farm-total' }, el('b', { text: 'Total: ' }), r.farm_total_cost + ' · ' + r.farm_total_time),
        steps
      ),
      el('div', { class: 'detail-foot', text: 'Implied value is this radar\u2019s model, not a market price and not a promise that a token is issued. A protocol here may still carry a token its DefiLlama record does not show.' })
    );
  }

  function openDetail(slug) {
    state.selected = slug;
    writeQuery();
    render();
    var panel = document.getElementById('detail');
    if (panel) { panel.scrollTop = 0; try { panel.focus({ preventScroll: true }); } catch (e) { panel.focus(); } }
  }
  function closeDetail() {
    state.selected = null;
    writeQuery();
    render();
  }

  function writeQuery() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.sort !== 'implied') p.set('sort', state.sort);
    if (state.dir === 'asc') p.set('dir', 'asc');
    if (state.watchlistOnly) p.set('watchlist', '1');
    if (state.selected) p.set('slug', state.selected);
    var qs = p.toString();
    try {
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : ''));
    } catch (e) {
      /* file:// pages may refuse replaceState; the page still works */
    }
  }

  function commit() {
    writeQuery();
    render();
  }

  function render() {
    var active = document.activeElement;
    var activeId = active && active.id ? active.id : null;
    var caret = null;
    try { if (activeId && typeof active.selectionStart === 'number') caret = active.selectionStart; } catch (e) { /* not a text field */ }

    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(formulaStrip());
    shell.appendChild(stats());
    shell.appendChild(controls());
    shell.appendChild(board());
    var method = methodology();
    if (method) shell.appendChild(method);
    app.appendChild(shell);

    var detail = detailPanel();
    if (detail) app.appendChild(detail);
    app.classList.toggle('detail-open', !!detail);
    app.setAttribute('aria-busy', 'false');

    if (activeId) {
      var again = document.getElementById(activeId);
      if (again) {
        try { again.focus({ preventScroll: true }); } catch (e) { again.focus(); }
        if (caret !== null) { try { again.setSelectionRange(caret, caret); } catch (e) { /* not a text field */ } }
      }
    }
  }

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.selected) closeDetail();
  });

  render();
})();
