// Token Launch Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders one static page: a model statement, a stats strip, search / category / chain / sort controls,
// the ranked table, and a per-protocol detail panel with the rank factors and the five farm steps.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA || !DATA.rows) {
    app.textContent = 'No radar data was found beside this page.';
    return;
  }

  var state = { q: '', category: 'all', chain: 'all', sort: 'implied', selected: null };
  var params = new URLSearchParams(window.location.search);
  if (params.get('q')) state.q = params.get('q');
  if (params.get('category')) state.category = params.get('category');
  if (params.get('chain')) state.chain = params.get('chain');
  if (params.get('sort')) state.sort = params.get('sort');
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
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (state.sort === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (state.sort === 'change') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av !== bv) return bv - av;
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
          el('div', { class: 'brand-sub', text: 'pre-token protocols · peer-multiple valuation' })
        )
      ),
      el('div', { class: 'top-meta' },
        el('span', null, 'as of ', el('b', { text: DATA.as_of })),
        el('span', null, 'model ', el('b', { text: DATA.model.version })),
        el('span', null, el('b', { text: String(DATA.stats.ranked) }), ' ranked')
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('div', { class: 'kicker', text: 'The watchlist is the floor, not the ceiling' }),
        el('h1', { text: DATA.stats.ranked + ' protocols with no token on record, ranked by what a token could be worth' }),
        el('p', { text: 'Only genuine pre-token protocols appear here. Before ranking, the radar sets aside wrapped, staked and bridged products of tokens that already trade, exchange fronts and versioned duplicates \u2014 the same rule as the snapshot\u2019s watchlist \u2014 and then ranks what remains. The rank is a peer-multiple model built from the snapshot\u2019s own TVL, growth and listing dates; every row carries a farm plan you can follow before or after a token is announced.' })
      ),
      el('div', { class: 'model-note' },
        el('h3', { text: 'Valuation model' }),
        el('p', { class: 'sub', text: DATA.model.statement }),
        el('p', { class: 'sub', style: 'margin-top:6px' },
          el('b', { text: 'Peers: ' }),
          DATA.model.tokenised_peers + ' tokenised protocols set the multiples. Protocols whose token already trades are excluded from the rank and used only as peer multiples.'
        )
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
      stat('Combined implied value', fmtUsd(s.combined_implied_usd), 'the whole board, added up'),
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
    [['implied', 'Implied value'], ['tvl', 'TVL'], ['change', '7-day change']].forEach(function (p) {
      var o = el('option', { value: p[0], text: p[1] });
      if (p[0] === state.sort) o.selected = true;
      sort.appendChild(o);
    });
    sort.addEventListener('change', function () { state.sort = sort.value; commit(); });

    return el('section', { class: 'controls', 'aria-label': 'Filters' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), cat),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chain),
      el('div', { class: 'field' }, el('label', { for: 'sort', text: 'Sort by' }), sort),
      el('span', { class: 'count' }, el('b', { text: String(visibleRows().length) }), ' of ' + DATA.stats.ranked + ' ranked')
    );
  }

  function sortTh(key, label) {
    var active = state.sort === key;
    return el('th', { class: 'r', scope: 'col' },
      el('button', { type: 'button', onclick: function () { state.sort = key; commit(); } },
        label,
        active ? el('span', { class: 'arrow', text: '\u2193' }) : null
      )
    );
  }

  function row(r, max) {
    var pct = Math.max(2, Math.round((r.implied_value_usd / max) * 100));
    var changeClass = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
    var tr = el('tr', { tabindex: '0', 'data-selected': state.selected === r.slug ? 'true' : 'false', 'aria-label': 'Open ' + r.name },
      el('td', { class: 'r' }, el('span', { class: 'rank', text: '#' + r.rank })),
      el('td', null, el('div', { class: 'protocol' },
        el('span', { class: 'pname' }, r.name, r.watchlist ? el('span', { class: 'pill', text: 'watchlist' }) : null),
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
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; commit(); } })
      ));
    }
    var max = list.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);
    var tbody = el('tbody');
    list.forEach(function (r) { tbody.appendChild(row(r, max)); });

    var table = el('table', { 'aria-label': 'Pre-token protocols ranked by implied value' },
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

  function detailPanel() {
    if (!state.selected) return null;
    var r = null;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === state.selected) { r = DATA.rows[i]; break; }
    if (!r) return null;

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
      dstat('Implied value', fmtUsd(r.implied_value_usd)),
      dstat('Implied / TVL', fmtMult(r.implied_multiple))
    );
    var equation = el('div', { class: 'equation' },
      'TVL ' + fmtUsd(r.tvl_usd) + ' × peer ' + fmtMult(r.peer_multiple) + ' × momentum ' + fmtMult(r.momentum_factor) +
      ' × maturity ' + fmtMult(r.maturity_factor) + ' × breadth ' + fmtMult(r.chain_factor) + ' = ' + fmtUsd(r.implied_value_usd)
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
      el('section', { class: 'dsection' },
        el('h3', { text: 'Why this rank' }),
        dstats,
        equation,
        el('div', { style: 'margin-top:12px' }, why)
      ),
      el('section', { class: 'dsection' },
        el('h3', { text: 'Farm plan · 5 steps' }),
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
    shell.appendChild(stats());
    shell.appendChild(controls());
    shell.appendChild(board());
    app.appendChild(shell);

    var detail = detailPanel();
    if (detail) app.appendChild(detail);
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
