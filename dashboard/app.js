// Token Radar v6 dashboard: ranked board + detail view from the
// generated data.js (compact rows, layout in main.ts). Hash-addressable
// filters/sorts, no network, no framework. Money fields are $ thousands.
(function () {
  var D = window.RADAR;
  var rows = D.rows;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  // $ thousands -> readable money
  function moneyK(k) {
    var v = k * 1000;
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2).replace(/0$/, '') + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(v >= 1e7 ? 1 : 2).replace(/\.?0+$/, '') + 'M';
    if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'k';
    return '$' + Math.round(v);
  }
  function money(v) {
    if (Math.abs(v) >= 1000) return '$' + Math.round(v).toLocaleString('en-US');
    return '$' + v.toFixed(Math.abs(v) < 10 ? 2 : 0);
  }
  var catOf = function (r) { return D.cats[r[3]]; };
  var chainsOf = function (r) {
    return r[4] === '' ? [] : r[4].split(',').map(function (i) { return D.chainNames[+i]; });
  };
  var verdictName = { F: 'FARM', W: 'WATCH', S: 'SKIP' };

  // ------------------------------------------------------------ header
  $('snap').innerHTML =
    'snapshot <b>' + esc(D.asOf) + '</b> · DefiLlama, sealed<br>' +
    D.total + ' protocols · watchlist floor $50M<br>board refits in your browser · no network';
  $('integrity').innerHTML =
    '<b>' + D.total + ' accounted</b><span class="sep">=</span>' +
    '<b>' + D.ranked + '</b> ranked pre-token<span class="sep">+</span>' +
    '<b>' + D.already + '</b> already-token, separated<span class="sep">+</span>' +
    '<b>' + D.setAside + '</b> set aside with reasons' +
    '<span class="dim"> (' + D.asideCopy + ' copy products, ' + D.asideVersioned + ' versioned)</span>' +
    '<span class="sep">·</span>watchlist <b>' + D.watchCovered + '/' + D.watchTotal + '</b> ranked' +
    '<span class="sep">·</span><span class="dim">already live, never ranked: ' +
    esc(D.tokenExamples.join(' · ')) + '</span>';
  var ev = [
    ['Token odds, held out', 'AUC ' + D.auc.toFixed(3),
      'Brier ' + D.brier.toFixed(3) + ' vs ' + D.baseBrier.toFixed(3) + ' guessing the base rate; ' +
      'peers-only AUC ' + D.peerAuc.toFixed(3) + '. Without the family footprint: AUC ' +
      D.aucNoFam.toFixed(3) + ' — that is why it stays.'],
    ['Value curve, tested twice', '×' + D.wfX.toFixed(2) + ' <small>walk-forward</small>',
      'Median fold-error fitting the older half, judging the newer. 5-fold CV ×' + D.cvX.toFixed(2) +
      '; naive mcap/TVL ratio ×' + D.naiveX.toFixed(2) + '.'],
    ['Uncertainty, printed', D.coverage + '% <small>band coverage</small>',
      'The 10–90% value band held ' + D.coverage + '% of held-out launches. Every row carries its band ' +
      'and a bootstrap rank range from 200 refits.'],
    ['Farm verdicts, costed', D.verdicts.FARM + ' FARM <small>/ ' + D.verdicts.WATCH + ' / ' + D.verdicts.SKIP + '</small>',
      'FARM / WATCH / SKIP. Gas, minutes and 4.3% T-bill carry priced per row; net $/hour vs a $12/hour hurdle.'],
  ];
  $('evidence').innerHTML = ev.map(function (e) {
    return '<div class="ev"><div class="k">' + e[0] + '</div><div class="v">' + e[1] +
      '</div><div class="d">' + e[2] + '</div></div>';
  }).join('');

  // ------------------------------------------------------------ routing
  function parseHash() {
    var out = {};
    location.hash.replace(/^#/, '').split('&').forEach(function (part) {
      var i = part.indexOf('=');
      if (i > 0) out[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1));
    });
    return out;
  }
  function setHash(params) {
    var parts = [];
    Object.keys(params).forEach(function (k) {
      if (params[k] !== '' && params[k] != null) parts.push(k + '=' + encodeURIComponent(params[k]));
    });
    location.hash = parts.join('&');
  }

  var SORTS = {
    rank: function (r) { return r[0]; },
    name: function (r) { return r[1].toLowerCase(); },
    tvl: function (r) { return r[6]; },
    chg: function (r) { return r[7] == null ? -999 : r[7]; },
    odds: function (r) { return r[9]; },
    implied: function (r) { return r[10]; },
    cond: function (r) { return r[11]; },
    net: function (r) { return r[15]; },
  };

  function filteredRows(p) {
    var q = (p.q || '').toLowerCase();
    return rows.filter(function (r) {
      if (q && (r[1] + ' ' + r[2]).toLowerCase().indexOf(q) < 0) return false;
      if (p.cat && catOf(r) !== p.cat) return false;
      if (p.chain && chainsOf(r).indexOf(p.chain) < 0) return false;
      if (p.verdict && r[14] !== p.verdict) return false;
      if (p.watch === '1' && !r[23]) return false;
      return true;
    });
  }

  function options(list, current, allLabel) {
    return '<option value="">' + allLabel + '</option>' + list.map(function (v) {
      return '<option' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
    }).join('');
  }

  function renderBoard(p) {
    var sortKey = SORTS[p.sort] ? p.sort : 'rank';
    var dir = p.dir === 'asc' ? 1 : p.dir === 'desc' ? -1 : (sortKey === 'rank' || sortKey === 'name' ? 1 : -1);
    var list = filteredRows(p).slice().sort(function (a, b) {
      var x = SORTS[sortKey](a), y = SORTS[sortKey](b);
      return (x < y ? -1 : x > y ? 1 : a[0] - b[0]) * dir;
    });
    var allCats = D.cats.slice().sort();
    var allChains = D.chainNames.slice().sort();
    var chips = [];
    if (p.q) chips.push('search “' + p.q + '”');
    if (p.cat) chips.push(p.cat);
    if (p.chain) chips.push('on ' + p.chain);
    if (p.verdict) chips.push(verdictName[p.verdict] + ' only');
    if (p.watch === '1') chips.push('watchlist only');
    if (sortKey !== 'rank') chips.push('sorted by ' + sortKey + (dir < 0 ? ' ↓' : ' ↑'));

    function th(key, label, num) {
      var arrow = sortKey === key ? ' <span class="arrow">' + (dir < 0 ? '↓' : '↑') + '</span>' : '';
      return '<th' + (num ? ' class="num"' : '') + '><button data-sort="' + key + '">' +
        label + arrow + '</button></th>';
    }
    var html =
      '<div class="controls">' +
      '<input type="search" id="f-q" placeholder="Search protocols…" value="' + esc(p.q || '') + '">' +
      '<select id="f-cat">' + options(allCats, p.cat, 'All categories') + '</select>' +
      '<select id="f-chain">' + options(allChains, p.chain, 'All chains') + '</select>' +
      '<select id="f-verdict"><option value="">All verdicts</option>' +
      ['F', 'W', 'S'].map(function (v) {
        return '<option value="' + v + '"' + (p.verdict === v ? ' selected' : '') + '>' +
          verdictName[v] + '</option>';
      }).join('') + '</select>' +
      '<label><input type="checkbox" id="f-watch"' + (p.watch === '1' ? ' checked' : '') +
      '> Watchlist only</label></div>' +
      '<p class="showing">Showing <b>' + list.length + ' of ' + D.ranked + '</b> ranked protocols' +
      (chips.length ? ' — ' + chips.map(function (c) {
        return '<span class="chip">' + esc(c) + '</span>';
      }).join('') : ' — ranked by implied value; click a row for its farm plan') + '</p>' +
      '<table class="board"><thead><tr>' +
      th('rank', 'Rank') + th('name', 'Protocol') + th('tvl', 'TVL', 1) +
      th('chg', '7d', 1) + th('odds', 'Token odds', 1) + th('implied', 'Implied value', 1) +
      th('cond', 'If launched', 1) + th('net', 'Verdict', 1) +
      '</tr></thead><tbody>' +
      list.map(function (r) {
        var chains = chainsOf(r);
        var chainText = chains.slice(0, 3).join(' · ') +
          (chains.length > 3 ? ' +' + (chains.length - 3) : '');
        var chg = r[7] == null ? '<span class="flat">—</span>'
          : '<span class="' + (r[7] > 0.05 ? 'up' : r[7] < -0.05 ? 'down' : 'flat') + '">' +
            (r[7] > 0 ? '+' : '') + r[7].toFixed(1) + '%</span>';
        return '<tr data-slug="' + esc(r[2]) + '">' +
          '<td><span class="rank">' + r[0] + '</span><span class="range">range ' +
            r[12] + '–' + r[13] + '</span></td>' +
          '<td><span class="pname">' + esc(r[1]) + '</span>' +
            (r[23] ? '<span class="tag watch">watchlist</span>' : '') +
            (r[5] >= 0 ? '<span class="tag own">own chain</span>' : '') +
            '<div class="pmeta">' + esc(catOf(r)) + ' · ' + esc(chainText) + '</div></td>' +
          '<td class="num plain">' + moneyK(r[6]) + '</td>' +
          '<td class="num plain">' + chg + '</td>' +
          '<td class="num"><span class="odds"><span class="bar"><span class="fill" style="width:' +
            r[9] + '%"></span></span><b>' + r[9] + '%</b></span></td>' +
          '<td class="num"><span class="money">' + moneyK(r[10]) + '</span>' +
            '<span class="band">' + moneyK(r[10] * D.bandMult[0]) + ' – ' + moneyK(r[10] * D.bandMult[1]) + '</span></td>' +
          '<td class="num plain">' + moneyK(r[11]) + '</td>' +
          '<td class="num"><span class="verdict ' + r[14] + '">' + verdictName[r[14]] + '</span>' +
            '<span class="net">net ' + money(r[15]) + '/h</span></td></tr>';
      }).join('') +
      '</tbody></table>';
    $('view').innerHTML = html;

    function update(mut) {
      var next = Object.assign({}, p);
      mut(next);
      setHash(next);
    }
    $('f-q').addEventListener('change', function (e) { update(function (n) { n.q = e.target.value; }); });
    $('f-cat').addEventListener('change', function (e) { update(function (n) { n.cat = e.target.value; }); });
    $('f-chain').addEventListener('change', function (e) { update(function (n) { n.chain = e.target.value; }); });
    $('f-verdict').addEventListener('change', function (e) { update(function (n) { n.verdict = e.target.value; }); });
    $('f-watch').addEventListener('change', function (e) {
      update(function (n) { n.watch = e.target.checked ? '1' : ''; });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-sort]'), function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-sort');
        update(function (n) {
          if (n.sort === key) n.dir = dir < 0 ? 'asc' : 'desc';
          else { n.sort = key; n.dir = ''; }
        });
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('tbody tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () {
        location.hash = 'detail=' + encodeURIComponent(tr.getAttribute('data-slug'));
      });
    });
  }

  // ------------------------------------------------------------ detail
  // Short playbook per category; the full costed steps are in board.json.
  var PLAYS = {
    'Dexs': ['Provide liquidity to a major pair (stable/stable or ETH/stable); obscure pairs can lose more to impermanent loss than any allocation returns.',
      'Trade through the pool 2–3 times a week; leave the LP position standing between rebalances.',
      'Check the fee tier weekly; under ~2% APR in fees, it is not paying for the lock-up.'],
    'Lending': ['Supply stablecoins (or ETH, where deepest) and keep it supplied; a standing balance is what lending launches reward.',
      'Borrow a little against it (under 25% LTV) and repay within the week, so both sides show.',
      'Health factor above 2.0, price alert set; a liquidation ends capital and history together.'],
    'Yield': ['Deposit in the flagship vault — longest track record over loudest headline APY.',
      'Compound or top up weekly; vault programmes weight duration over churn.',
      'Read the strategy monthly; exit if it rotates somewhere you would not hold directly.'],
    'Yield Aggregator': ['Deposit in the vault whose strategy you can name and verify, not the top-APY listing.',
      'Add ~2% of the position weekly, so participation looks continuing, not one-off.',
      'Watch the share price; falling means the strategy loses money, points or not.'],
    'RWA': ['Allocate only after confirming redemption terms and the issuer of record.',
      'Hold through a full distribution cycle and reinvest the distribution.',
      'Check the collateral report monthly; the risk is issuer and custody.'],
    'Risk Curators': ['Deposit in a curated vault and note curator and markets; you farm the curator layer.',
      'Stay through a curator reallocation and log changes; duration is the signal.',
      'Allocation to a sub-$5M market or single borrower is an exit trigger.'],
    'Derivatives': ['Fund a margin account, trade small and hedged; the goal is volume history, not directional profit.',
      '3–5 small trades a week, delta-neutral where possible, fees under 1% of capital a month.',
      'Never more than 5% of the account behind one position.'],
    'CDP': ['Mint the stablecoin at 200%+ collateralisation; hold it or provide it as liquidity.',
      'Put the minted stable to work in one venue; top up collateral if the ratio drifts.',
      'Watch peg and ratio weekly; a depeg means unwind immediately.'],
    'Basis Trading': ['Delta-neutral basis: long spot or LP, short the perp, sized so funding is the return.',
      'Rebalance weekly, log funding; two negative-funding weeks means pause.',
      'Keep a 30%+ margin buffer on the short leg.'],
    'Onchain Capital Allocator': ['Deposit after reading which venues it routes to; allocation history is the product.',
      'Leave it through two rebalancing cycles; one small top-up a month.',
      'Compare with plain holding monthly; trailing means complexity is unpaid.'],
    'Liquidity Manager': ['Managed concentrated-liquidity vault, major pair; the manager pays rebalance gas.',
      'Check range weekly; move only after two out-of-range checks.',
      'Fees vs holding the pair: trailing by over 3% means withdraw.'],
    'Leveraged Farming': ['Leveraged farm at no more than 2x, stable or ETH pair only.',
      'Harvest and compound weekly; deleverage if borrow rate passes farm yield.',
      'Hard exit if position value falls 15% from entry.'],
    'Restaking': ['Restake ETH or its liquid staking token; operators with a public record.',
      'Delegate, then leave it; rewards weight duration.',
      'Read slashing terms for every service secured; opt out of any you cannot state.'],
    'Staking Pool': ['Stake and keep the receipt token in the same wallet; splitting dilutes the record.',
      'Claim and restake monthly; gas under 1% of the position.',
      'Confirm the unstaking queue first; exit over 14 days means halve the size.'],
    'Chain': ['Bridge on and use flagship apps: one DEX position, one lending supply, split evenly.',
      '3–5 genuine transactions a week across 2+ applications; breadth is rewarded.',
      'Only the farming amount stays on this chain; bridge risk is real.'],
    'Cross Chain Bridge': ['Bridge the two deepest routes, then put arrived funds to work instead of bridging back.',
      'One genuine transfer every two weeks, alternating directions, fees under 0.5%.',
      'Never leave funds sitting in the bridge contract.'],
  };
  var DEFAULT_PLAY = ['Deposit into the core product, deepest market available, and keep it there.',
    'Use it genuinely once or twice a week so history shows continuing use.',
    'Re-check monthly: TVL halved or team silent means withdraw first.'];

  function scatter(r) {
    // Peer cohort (log10 TVL, log10 cap) x100, with this row marked.
    var W = 520, H = 240, pad = 34;
    var xs = D.cohort.map(function (c) { return c[0] / 100; });
    var ys = D.cohort.map(function (c) { return c[1] / 100; });
    var x0 = Math.min.apply(null, xs.concat([Math.log10(Math.max(r[6] * 1000, 1))])) - 0.2;
    var x1 = Math.max.apply(null, xs) + 0.2;
    var y0 = Math.min.apply(null, ys) - 0.2, y1 = Math.max.apply(null, ys) + 0.2;
    var X = function (v) { return pad + (v - x0) / (x1 - x0) * (W - pad - 10); };
    var Y = function (v) { return H - pad - (v - y0) / (y1 - y0) * (H - pad - 12); };
    var pts = D.cohort.map(function (c) {
      return '<circle cx="' + X(c[0] / 100).toFixed(1) + '" cy="' + Y(c[1] / 100).toFixed(1) +
        '" r="3.2" fill="#9db8ad" opacity="0.75"/>';
    }).join('');
    var mx = X(Math.log10(Math.max(r[6] * 1000, 1))), my = Y(Math.log10(Math.max(r[11] * 1000, 1)));
    return '<svg class="scatter" viewBox="0 0 ' + W + ' ' + H + '" role="img" ' +
      'aria-label="Peer scatter: market cap against TVL">' +
      '<line x1="' + pad + '" y1="' + (H - pad) + '" x2="' + (W - 10) + '" y2="' + (H - pad) + '" stroke="#d8d5c9"/>' +
      '<line x1="' + pad + '" y1="10" x2="' + pad + '" y2="' + (H - pad) + '" stroke="#d8d5c9"/>' +
      pts +
      '<circle cx="' + mx.toFixed(1) + '" cy="' + my.toFixed(1) + '" r="6" fill="#0e7c66" stroke="#fff" stroke-width="2"/>' +
      '<text x="' + (pad + 2) + '" y="' + (H - 10) + '" font-size="11" fill="#5d6b63">TVL (log) →</text>' +
      '<text x="4" y="20" font-size="11" fill="#5d6b63">cap (log)</text></svg>';
  }

  function renderDetail(slug) {
    var r = null;
    rows.forEach(function (x) { if (x[2] === slug) r = x; });
    if (!r) { location.hash = ''; return; }
    var chains = chainsOf(r);
    var cheap = D.chainNames[r[16]];
    var weeks = r[28], capital = r[17], cost = r[18], minutes = r[19];
    var expected = r[20], tx = r[21], gasPerTx = r[22];
    var gasTotal = tx * gasPerTx;
    var carry = capital * 0.043 * weeks / 52;
    var weeklyTx = Math.round((tx - 4) / weeks);
    var minPerWeek = Math.round((minutes - 80) / weeks);
    var play = PLAYS[catOf(r)] || DEFAULT_PLAY;
    var ageText = r[8] == null ? 'no listing date recorded'
      : r[8] >= 730 ? (r[8] / 365.25).toFixed(1) + ' years with no token recorded'
      : r[8] + ' days with no token recorded';
    var growth = r[7] == null
      ? 'The snapshot reports no 7-day TVL change: start at half tier until two weekly readings exist.'
      : r[7] < -10 ? 'TVL fell ' + Math.abs(r[7]).toFixed(1) + '% in the snapshot week: stage entry in two halves a week apart.'
      : r[7] > 15 ? 'TVL jumped ' + r[7].toFixed(1) + '% in the snapshot week: enter at full tier now; late capital usually earns less.'
      : 'TVL moved ' + r[7].toFixed(1) + '% in the snapshot week, a calm reading: enter at full tier in one deposit.';
    var steps = [
      ['Set up on ' + cheap + ', the cheapest of its ' + chains.length + ' listed chain' +
        (chains.length === 1 ? '' : 's') + ' at an estimated ' + money(gasPerTx) +
        ' of gas per transaction: fund, approve, first deposit.',
        '3 transactions · ' + money(3 * gasPerTx) + ' gas · 60 minutes'],
      [play[0] + ' Capital tier ' + money(capital) + ' against ' + moneyK(r[6]) + ' TVL.',
        money(capital) + ' capital · ' + money(carry) + ' T-bill carry over ' + weeks + ' weeks'],
      [play[1], weeklyTx + ' tx/week × ' + weeks + ' weeks · ' + money(weeklyTx * weeks * gasPerTx) +
        ' gas · ' + minPerWeek + ' min/week'],
      [play[2], 'no transactions · weekly check'],
      [growth, 'entry timing'],
      ['Review at week ' + weeks + ': all-in cost about ' + money(cost) + ' (' + money(gasTotal) +
        ' gas for ' + tx + ' transactions + ' + money(carry) + ' carry + ' +
        (minutes / 60).toFixed(1) + ' hours at $12/hour). Expected pro-rata share ' + money(expected) +
        ', net ' + money(r[15]) + '/hour — verdict ' + verdictName[r[14]] +
        '; renew only if TVL and odds still support it.',
        '1 transaction · 20 minutes'],
    ];
    var specRows = D.specs.map(function (s, i) {
      return '<tr' + (i === D.usedIdx ? ' class="used"' : '') + '><td>' + esc(s[0]) +
        (i === D.usedIdx ? ' — kept' : '') + '</td><td class="num">×' + s[1].toFixed(2) +
        '</td><td class="num">×' + s[2].toFixed(2) + '</td><td class="num">' + s[3] + '%</td></tr>';
    }).join('');
    var weightRows = D.oddsWeights.map(function (w) {
      return '<tr><td>' + esc(w[0]) + '</td><td class="num">' + (w[1] > 0 ? '+' : '') +
        w[1].toFixed(2) + ' ± ' + w[2].toFixed(2) + '</td></tr>';
    }).join('');
    var calib = D.calibration.map(function (c) {
      return Math.round(c[0] * 100) + '%→' + Math.round(c[1] * 100) + '% (n=' + c[2] + ')';
    }).join(' · ');

    $('view').innerHTML =
      '<p style="margin:22px 0 0"><a class="back" href="#">← All ' + D.ranked + ' ranked protocols</a></p>' +
      '<div class="detail-head"><div><h2>#' + r[0] + ' ' + esc(r[1]) +
      (r[23] ? '<span class="tag watch">watchlist</span>' : '') +
      (r[5] >= 0 ? '<span class="tag own">own chain: ' + esc(D.chainNames[r[5]]) + '</span>' : '') +
      '</h2><div class="pmeta">' + esc(catOf(r)) + ' · ' + esc(chains.join(' · ')) +
      ' · TVL ' + moneyK(r[6]) + ' · ' + ageText + ' · bootstrap rank range ' + r[12] + '–' + r[13] +
      '</div></div>' +
      '<div class="big-verdict"><span class="verdict ' + r[14] + '">' + verdictName[r[14]] + '</span>' +
      '<span class="net">net ' + money(r[15]) + '/hour vs $12 hurdle<br>' + money(capital) +
      ' on ' + esc(cheap) + ' · ' + weeks + ' weeks</span></div></div>' +

      '<div class="decomp">' +
      '<div class="step-card"><div class="k">Size curve</div><div class="v">' + moneyK(r[11] / r[27]) + '</div>' +
      '<div class="d">Huber log-log cap on TVL, fitted to ' + D.trainN + ' live-token peers (cap ≥ $5M; ' +
      D.deadN + ' dead caps excluded).</div></div><div class="op">×</div>' +
      '<div class="step-card"><div class="k">Age &amp; chains</div><div class="v">×' + r[27].toFixed(2) + '</div>' +
      '<div class="d">Adjustment for age and chain count — kept only because it passed both held-out tests.</div></div><div class="op">=</div>' +
      '<div class="step-card"><div class="k">Value if launched</div><div class="v">' + moneyK(r[11]) + '</div>' +
      '<div class="d">What a token would be worth if the record stayed as it is.</div></div><div class="op">×</div>' +
      '<div class="step-card final"><div class="k">Implied value · odds ' + r[9] + '%</div><div class="v">' +
      moneyK(r[10]) + '</div><div class="d">10–90% band ' + moneyK(r[10] * D.bandMult[0]) + ' – ' + moneyK(r[10] * D.bandMult[1]) +
      '. Odds are cross-sectional peer evidence, not a launch date.</div></div></div>' +

      '<div class="cols"><div class="panel"><h3>Farm plan — costed</h3>' +
      '<p class="lede">Expected share assumes 5% of implied value reaches farmers, split pro-rata over ' +
      'participating capital at 2% of TVL. Your ' + money(capital) + ' is ' +
      (100 * capital / (0.02 * r[6] * 1000)).toFixed(3) + '% of that pool.</p>' +
      '<ol class="plan">' + steps.map(function (s) {
        return '<li>' + esc(s[0]) + '<span class="costline">' + esc(s[1]) + '</span></li>';
      }).join('') + '</ol></div>' +

      '<div><div class="panel"><h3>Why these odds?</h3><table class="facts">' +
      '<tr><td>Peer token odds</td><td>' + r[9] + '%</td></tr>' +
      '<tr><td>Brand-family siblings</td><td>' + r[24] + ' (' + r[25] + ' record a token)</td></tr>' +
      '<tr><td>' + esc(catOf(r)) + ' token rate</td><td>' + r[26] + '%</td></tr>' +
      '<tr><td>Age, no token recorded</td><td>' + (r[8] == null ? 'no date' : r[8] + ' days') + '</td></tr>' +
      '<tr><td>Chains</td><td>' + chains.length + '</td></tr>' +
      '<tr><td>7-day TVL change</td><td>' + (r[7] == null ? 'unreported' : (r[7] > 0 ? '+' : '') + r[7].toFixed(1) + '%') + '</td></tr>' +
      '<tr><td>All-in farm cost</td><td>' + money(cost) + '</td></tr>' +
      '<tr><td>Expected share</td><td>' + money(expected) + '</td></tr>' +
      '</table></div>' +
      '<div class="panel" style="margin-top:14px"><h3>Against the peer cohort</h3>' +
      '<p class="lede">' + D.trainN + ' live-token peers the curve was fitted to; the green dot is ' +
      esc(r[1]) + ' at its value-if-launched.</p>' + scatter(r) + '</div></div></div>' +

      '<div class="panel method"><h3>Method, in the open</h3><div class="grid">' +
      '<div><h4>Value specs — both held-out tests</h4><table><tr><th>Spec</th><th class="num">CV</th>' +
      '<th class="num">Walk-fwd</th><th class="num">Band</th></tr>' + specRows + '</table>' +
      '<p>Median fold-error; lower is better. The kept spec wins on the geometric mean of the two tests. ' +
      'Naive median mcap/TVL: CV ×' + D.naiveX.toFixed(2) + '. Refitting including dead caps: ×' +
      D.allPeerX.toFixed(2) + ' (sensitivity, not used). Coefficients: ' +
      D.coefLabels.map(function (l, i) {
        return esc(l) + ' ' + D.coef[i].toFixed(2) + '±' + (D.coefSe[i] || 0).toFixed(2);
      }).join(', ') + '.</p></div>' +
      '<div><h4>Odds weights (log-odds ± Fisher SE)</h4><table>' + weightRows + '</table>' +
      '<p>Held-out AUC ' + D.auc.toFixed(3) + ', Brier ' + D.brier.toFixed(3) + ' (λ=' + D.lambda +
      ' chosen out-of-fold). Calibration, predicted→observed: ' + calib + '. ' +
      'Every rate feature is built from training rows only, so no fold leaks into its own odds.</p></div>' +
      '</div></div>';
  }

  function render() {
    var p = parseHash();
    if (p.detail) renderDetail(p.detail);
    else renderBoard(p);
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', render);
  render();
})();
