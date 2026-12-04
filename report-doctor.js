(function() {
  var fileInput = document.getElementById('report-file');
  var jsonInput = document.getElementById('report-json');
  var analyzeButton = document.getElementById('analyze-report');
  var clearButton = document.getElementById('clear-report');
  var errorBox = document.getElementById('doctor-error');
  var output = document.getElementById('doctor-output');
  var title = document.getElementById('doctor-title');
  var status = document.getElementById('doctor-status');
  var metrics = document.getElementById('doctor-metrics');
  var findings = document.getElementById('doctor-findings');
  var actions = document.getElementById('doctor-actions');
  var support = document.getElementById('doctor-support');
  var copyButton = document.getElementById('copy-support');
  var emailLink = document.getElementById('email-support');
  var bootstrapFileInput = document.getElementById('bootstrap-file');
  var bootstrapJsonInput = document.getElementById('bootstrap-json');
  var tagsSection = document.getElementById('doctor-tags-section');
  var tagsTable = document.getElementById('doctor-tags-table');
  var tagsSummary = document.getElementById('doctor-tags-summary');
  var reportReadVersion = 0;
  var bootstrapReadVersion = 0;
  var errorSource = '';

  var PDF_REPORT_ERROR = 'That looks like a PDF drawing, not an import report. Choose the _import_report.json file saved next to your drawing (or open Import Health to find it).';
  var INVALID_REPORT_JSON_ERROR = 'This file is not a valid JSON report. Choose the _import_report.json or Ready Check JSON file from the importer.';
  var UNEXPECTED_REPORT_ERROR = 'Could not analyze this report because its structure is unexpected or incomplete. Choose an unmodified _import_report.json or Ready Check JSON file from the importer.';
  var PDF_BOOTSTRAP_ERROR = 'That looks like a PDF drawing, not a parts list file. Choose the parts_bootstrap.json file saved by the importer (schema bcs.parts_bootstrap/1.0).';
  var INVALID_BOOTSTRAP_JSON_ERROR = 'Could not parse parts sidecar JSON: this parts file is not valid JSON. Choose the parts_bootstrap.json file saved by the importer (schema bcs.parts_bootstrap/1.0).';

  if (!jsonInput || !analyzeButton) return;

  function looksLikePdfText(text) {
    if (typeof text !== 'string' || !text) return false;
    var head = text.slice(0, 1024).replace(/^\uFEFF/, '');
    return /^\s*%PDF-/i.test(head) || head.indexOf('%PDF-') >= 0;
  }

  function isPdfFile(file) {
    if (!file || typeof file !== 'object') return false;
    var name = typeof file.name === 'string' ? file.name.trim().toLowerCase() : '';
    var type = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
    return /\.pdf$/.test(name) || type === 'application/pdf';
  }

  function bootstrapRows(data) {
    if (!data || typeof data !== 'object') return [];
    if (Array.isArray(data.rows)) return data.rows;
    if (Array.isArray(data.parts)) return data.parts;
    if (Array.isArray(data.candidates)) return data.candidates;
    return [];
  }

  // R21 corrective §6: every displayed parts-list value is sidecar-controlled
  // (user-supplied JSON) and must never reach an HTML parser. Rows are built
  // with createElement/textContent and explicit attribute assignment only —
  // report-doctor.js must contain no innerHTML sinks fed by report/sidecar
  // data (regression test: tests/report_doctor_xss_test.js).
  var TAG_ORIGIN = 'https://bluecollar-systems.com';
  if (document.documentElement && document.documentElement.getAttribute('data-local-test-build') === 'true' &&
      typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
    TAG_ORIGIN = location.origin;
  }

  function isValidPartId(value) {
    // part_id is an opaque UUID minted by the Steel Logic app (R21-13,
    // part.schema.json). Accept conservative opaque-ID characters only;
    // anything else gets no tag link.
    return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
  }

  function tableCell(className, text) {
    var td = document.createElement('td');
    td.className = className;
    td.textContent = text;
    return td;
  }

  // parts is null (no parts file, or one that could not be read: the section
  // is hidden) or { rows, note } from parseBootstrapInput. The section lives
  // outside #doctor-output, so a parts file shows on its own, with no report.
  function renderTagsTable(parts) {
    if (!tagsSection || !tagsTable) return;
    clearNode(tagsTable);
    if (tagsSummary) tagsSummary.textContent = '';
    if (!parts) {
      tagsSection.classList.add('hidden');
      return;
    }
    var rows = parts.rows;
    tagsSection.classList.remove('hidden');
    if (!rows.length) {
      if (tagsSummary) {
        tagsSummary.textContent = 'This parts file lists no parts' +
          (parts.note ? ' (note in the file: ' + safeText(parts.note) + ').' : '.');
      }
      return;
    }
    var linked = 0;
    var table = document.createElement('table');
    table.className = 'w-full text-sm text-left text-gray-300 border border-gray-700';
    var thead = document.createElement('thead');
    var headRow = document.createElement('tr');
    headRow.className = 'bg-gray-900/60';
    var headings = ['Piece mark', 'Profile', 'Qty', 'Tag URL', ''];
    for (var h = 0; h < headings.length; h++) {
      var th = document.createElement('th');
      th.className = 'p-3';
      th.textContent = headings[h];
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);
    var tbody = document.createElement('tbody');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i] || {};
      // R21-10: only rows that carry a real part_id get a tag URL. Bootstrap
      // rows have none; minting a random UUID here produced tag URLs that
      // were unresolvable by design (nothing ever persisted them).
      var partId = row.part_id;
      var tr = document.createElement('tr');
      tr.className = 'border-t border-gray-700';
      tr.appendChild(tableCell('p-3 font-mono', safeText(row.piece_mark || row.mark || '—')));
      tr.appendChild(tableCell('p-3', safeText(row.profile_hint || row.designation || '—')));
      tr.appendChild(tableCell('p-3', safeText(row.quantity == null ? 1 : row.quantity)));
      if (isValidPartId(partId)) {
        linked++;
        var tagUrl = TAG_ORIGIN + '/p/' + encodeURIComponent(partId);
        tr.appendChild(tableCell('p-3 font-mono text-xs', tagUrl));
        var buttonCell = document.createElement('td');
        buttonCell.className = 'p-3';
        var copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'copy-tag bg-gray-700 hover:bg-gray-600 px-3 py-1 rounded text-xs';
        copyBtn.setAttribute('data-url', tagUrl);
        copyBtn.setAttribute('aria-label', 'Copy tag URL for ' + safeText(row.piece_mark || row.mark || partId));
        copyBtn.textContent = 'Copy';
        buttonCell.appendChild(copyBtn);
        tr.appendChild(buttonCell);
      } else {
        tr.appendChild(tableCell('p-3 text-gray-500',
          (partId === undefined || partId === null || partId === '')
            ? '— (no part_id in sidecar)'
            : '— (invalid part_id in sidecar)'));
        tr.appendChild(tableCell('p-3', ''));
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tagsTable.appendChild(table);
    if (tagsSummary) {
      var count = rows.length + (rows.length === 1 ? ' part' : ' parts') + ' listed. ';
      if (linked === 0) {
        tagsSummary.textContent = count + 'No row carries a part_id, so there are no tag links.';
      } else if (linked === rows.length) {
        tagsSummary.textContent = count + (rows.length === 1 ? 'It has a tag link.' : 'Every part has a tag link.');
      } else {
        tagsSummary.textContent = count + linked + ' of ' + rows.length + (linked === 1 ? ' has' : ' have') +
          ' a tag link; the others carry no valid part_id.';
      }
    }
    var copyButtons = tagsTable.querySelectorAll('.copy-tag');
    for (var j = 0; j < copyButtons.length; j++) {
      copyButtons[j].addEventListener('click', function() {
        var url = this.getAttribute('data-url');
        if (url) copyText(url, this, 'Copy');
      });
    }
  }

  function hasBootstrapInput() {
    return Boolean(bootstrapJsonInput && bootstrapJsonInput.value.trim());
  }

  // Returns null when no parts file is given or it cannot be used (the reason
  // goes to the error line), otherwise { rows, note } for renderTagsTable.
  function parseBootstrapInput() {
    var text = bootstrapJsonInput ? bootstrapJsonInput.value.trim() : '';
    if (!text) return null;
    try {
      var data = JSON.parse(text);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        setError('The parts sidecar must be a JSON object containing rows, parts, or candidates. Report Doctor expects schema bcs.parts_bootstrap/1.0.', 'bootstrap');
        return null;
      }
      if (data.schema && data.schema !== 'bcs.parts_bootstrap/1.0') {
        setError('Unsupported parts sidecar schema: ' + safeText(data.schema) + '. This parts file is not schema bcs.parts_bootstrap/1.0, so its rows were not listed.', 'bootstrap');
        return null;
      }
      if (!Array.isArray(data.rows) && !Array.isArray(data.parts) && !Array.isArray(data.candidates)) {
        setError('The parts sidecar must be a JSON object containing rows, parts, or candidates. Report Doctor expects schema bcs.parts_bootstrap/1.0.', 'bootstrap');
        return null;
      }
      return { rows: bootstrapRows(data), note: typeof data.note === 'string' ? data.note.trim() : '' };
    } catch (_) {
      setError(looksLikePdfText(text) ? PDF_BOOTSTRAP_ERROR : INVALID_BOOTSTRAP_JSON_ERROR, 'bootstrap');
      return null;
    }
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function setError(message, source) {
    if (!errorBox) return;
    errorBox.textContent = message || '';
    errorSource = message ? (source || '') : '';
  }

  function clearErrorFor(source) {
    if (!source || errorSource === source) {
      setError('');
    }
  }

  function copyText(text, button, label) {
    function copied() {
      button.textContent = 'Copied';
      setTimeout(function() { button.textContent = label; }, 1600);
    }
    function fallback() {
      var input = document.createElement('textarea');
      input.value = text;
      input.setAttribute('readonly', '');
      input.setAttribute('aria-label', 'Text to copy');
      input.style.position = 'fixed';
      input.style.opacity = '0';
      document.body.appendChild(input);
      try {
        input.select();
        if (!document.execCommand || !document.execCommand('copy')) throw new Error('Copy unavailable');
        copied();
      } catch (_) {
        setError('Copy failed. Select the displayed text and copy it manually.', 'copy');
      } finally {
        document.body.removeChild(input);
        button.focus();
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(text).then(copied).catch(fallback);
      } catch (_) {
        fallback();
      }
    } else {
      fallback();
    }
  }

  function resetResult() {
    if (output) output.classList.add('hidden');
    if (tagsSection) tagsSection.classList.add('hidden');
    [metrics, findings, actions, tagsTable].forEach(function(node) {
      if (node) clearNode(node);
    });
    if (tagsSummary) tagsSummary.textContent = '';
    if (title) title.textContent = '';
    if (status) {
      status.className = 'doctor-pill';
      status.textContent = 'Waiting';
    }
    if (support) support.textContent = '';
    if (emailLink) emailLink.href = 'mailto:support@bluecollar-systems.com';
  }

  function safeText(value) {
    if (value === null || value === undefined || value === '') return 'Unknown';
    if (typeof value === 'number') return String(value);
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    return String(value);
  }

  function getPath(obj, path) {
    var current = obj;
    for (var i = 0; i < path.length; i++) {
      if (!current || typeof current !== 'object') return undefined;
      current = current[path[i]];
    }
    return current;
  }

  function firstValue(obj, paths) {
    for (var i = 0; i < paths.length; i++) {
      var value = getPath(obj, paths[i]);
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return undefined;
  }

  function toNumber(value) {
    if (typeof value === 'number' && isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
      var parsed = Number(value);
      if (isFinite(parsed)) return parsed;
    }
    return null;
  }

  function objectValue(obj, names) {
    if (!obj || typeof obj !== 'object') return undefined;
    for (var i = 0; i < names.length; i++) {
      var value = obj[names[i]];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return undefined;
  }

  function formatMs(value) {
    var n = toNumber(value);
    if (n === null) return 'Unknown';
    if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 1 : 2) + ' s';
    return Math.round(n) + ' ms';
  }

  function metric(label, value) {
    var card = document.createElement('div');
    card.className = 'doctor-metric bg-gray-800/50 border border-gray-700 rounded-xl';
    var small = document.createElement('p');
    small.className = 'text-xs text-gray-400 uppercase tracking-widest';
    small.textContent = label;
    var strong = document.createElement('p');
    strong.className = 'text-xl font-bold text-gray-100';
    strong.textContent = safeText(value);
    card.appendChild(small);
    card.appendChild(strong);
    metrics.appendChild(card);
  }

  function addListItem(list, text) {
    var li = document.createElement('li');
    li.textContent = text;
    list.appendChild(li);
  }

  function detectBuildStamp(report) {
    return firstValue(report, [
      ['report_meta', 'build_stamp'],
      ['extra', 'report_meta', 'build_stamp'],
      ['metadata', 'build_stamp']
    ]);
  }

  function detectHost(report) {
    var raw = firstValue(report, [
      ['app', 'name'],
      ['application', 'name'],
      ['tool'],
      ['host', 'app'],
      ['host', 'name'],
      ['host'],
      ['extra', 'host'],
      ['extra', 'target_app'],
      ['metadata', 'host']
    ]);
    var text = typeof raw === 'string' && raw.trim() ? raw.trim() : 'Unknown';
    if (text === 'Unknown' && isResumableImportReport(report)) return 'LibreCAD';
    var lower = text.toLowerCase();
    if (lower.indexOf('sketchup') >= 0) return 'SketchUp';
    if (lower.indexOf('freecad') >= 0) return 'FreeCAD';
    if (lower.indexOf('librecad') >= 0 || lower.indexOf('dxf') >= 0) return 'LibreCAD';
    if (lower.indexOf('blender') >= 0) return 'Blender';
    return text === 'Unknown' ? 'Unknown host' : text;
  }

  function detectVersion(report) {
    return firstValue(report, [
      ['app', 'version'],
      ['application', 'version'],
      ['importer', 'version'],
      ['version'],
      ['extra', 'version'],
      ['metadata', 'version']
    ]);
  }

  function detectTextMode(report) {
    return firstValue(report, [
      ['extra', 'text_mode'],
      ['text_mode'],
      ['options', 'text_mode'],
      ['config', 'text_mode']
    ]);
  }

  function detectRequestedMode(report) {
    return firstValue(report, [
      ['extra', 'requested_mode'],
      ['extra', 'import_mode'],
      ['extra', 'mode'],
      ['options', 'import_mode'],
      ['options', 'mode'],
      ['config', 'import_mode'],
      ['config', 'mode'],
      ['mode']
    ]);
  }

  function detectResolvedMode(report) {
    return firstValue(report, [
      ['extra', 'resolved_mode'],
      ['extra', 'auto_resolved_mode'],
      ['result', 'resolved_mode'],
      ['resolved_mode'],
      ['summary', 'resolved_mode']
    ]);
  }

  function detectTotalMs(report) {
    return firstValue(report, [
      ['performance', 'total_ms'],
      ['performance', 'phases', 'total_ms'],
      ['extra', 'total_ms']
    ]);
  }

  function resultNumber(report, keyNames) {
    for (var i = 0; i < keyNames.length; i++) {
      var key = keyNames[i];
      var value = firstValue(report, [
        ['result', key],
        ['summary', key],
        [key]
      ]);
      var number = toNumber(value);
      if (number !== null) return number;
    }
    return null;
  }

  function collectTextBreakdown(report) {
    var actual = firstValue(report, [
      ['extra', 'actual_text_breakdown'],
      ['extra', 'text_breakdown'],
      ['result', 'text_breakdown'],
      ['summary', 'text_breakdown'],
      ['text_breakdown']
    ]);
    var breakdown = {
      labels: resultNumber(report, ['labels', 'text_labels', 'editable_text']),
      text3d: resultNumber(report, ['text3d', 'text_3d', '3d_text']),
      outlines: resultNumber(report, ['glyphs', 'text_glyphs', 'outlines', 'text_geometry']),
      total: resultNumber(report, ['text', 'texts', 'text_items', 'text_entities'])
    };
    if (actual && typeof actual === 'object') {
      if (breakdown.labels === null) breakdown.labels = toNumber(objectValue(actual, ['labels', 'text_labels', 'editable_text']));
      if (breakdown.text3d === null) breakdown.text3d = toNumber(objectValue(actual, ['text3d', 'text_3d', '3d_text']));
      if (breakdown.outlines === null) breakdown.outlines = toNumber(objectValue(actual, ['outlines', 'glyphs', 'text_glyphs', 'text_geometry']));
      if (breakdown.total === null) breakdown.total = toNumber(objectValue(actual, ['total', 'text', 'text_items']));
    }
    var extra = report.extra || {};
    if (typeof extra === 'object') {
      if (breakdown.outlines === null) breakdown.outlines = toNumber(extra.text_glyph_estimate);
      if (breakdown.total === null) breakdown.total = toNumber(extra.text_source_spans);
    }
    return breakdown;
  }

  function fallbackUsed(report) {
    var value = firstValue(report, [
      ['fallback', 'used'],
      ['extra', 'fallback_used'],
      ['fallback_used']
    ]);
    return value === true || value === 'true' || value === 1 || value === '1';
  }

  function fallbackReason(report) {
    return firstValue(report, [
      ['fallback', 'reason'],
      ['extra', 'fallback_reason'],
      ['fallback_reason']
    ]);
  }


  function collectModel3d(report) {
    var block = firstValue(report, [
      ['extra', 'model_3d'],
      ['model_3d']
    ]);
    if (!block || typeof block !== 'object') return null;
    return block;
  }

  function collectModel3dIntent(report) {
    var block = firstValue(report, [
      ['extra', 'model_3d_intent'],
      ['model_3d_intent']
    ]);
    if (!block || typeof block !== 'object') return null;
    return block;
  }

  function model3dTriState(value) {
    if (value === true || value === 'true' || value === 1 || value === '1') return true;
    if (value === false || value === 'false' || value === 0 || value === '0') return false;
    return null;
  }

  function model3dReason(block) {
    if (!block || typeof block !== 'object') return undefined;
    return objectValue(block, ['reason', 'skipped_reason']);
  }

  function candidateCount(value) {
    if (Array.isArray(value)) return value.length;
    if (value && typeof value === 'object') return Object.keys(value).length;
    var n = toNumber(value);
    return n === null ? 0 : n;
  }

  function rendererSummary(report) {
    var renderers = firstValue(report, [
      ['extra', 'text_renderers'],
      ['text_renderers']
    ]);
    if (!Array.isArray(renderers) || renderers.length === 0) return 'Unknown';
    var names = {};
    renderers.forEach(function(item) {
      if (!item || typeof item !== 'object') return;
      var name = item.renderer || item.engine || item.source || item.mode;
      if (name) names[String(name)] = true;
    });
    var keys = Object.keys(names);
    return keys.length ? keys.join(', ') : String(renderers.length) + ' renderer entries';
  }

  function normalizeModeName(value) {
    var mode = String(value || '').toLowerCase().replace(/[\s-]+/g, '_');
    if (mode === '3dtext' || mode === 'text_3d') return '3d_text';
    if (mode === 'outline' || mode === 'outlines') return 'glyphs';
    return mode;
  }

  function collectEntityVerification(report) {
    var raw = firstValue(report, [
      ['extra', 'actual_text_entity_types'],
      ['extra', 'text_entity_verification'],
      ['actual_text_entity_types']
    ]);
    if (!raw || typeof raw !== 'object') return null;
    var requested = null;
    var observed = raw;
    if (raw.observed && typeof raw.observed === 'object') {
      observed = raw.observed;
      requested = raw.requested || null;
    }
    if (observed.entity_type !== undefined) {
      // Backward-compatible TextEntityVerification shape:
      // { entity_type, count, font_rendered, examples, native_label?, ... }
      var single = {};
      single[normalizeModeName(observed.entity_type)] = toNumber(observed.count) || 0;
      var observedKeys = Object.keys(observed);
      for (var oi = 0; oi < observedKeys.length; oi++) {
        var key = observedKeys[oi];
        if (key === 'count' || key === 'font_rendered' || key === 'examples' || key === 'entity_type') continue;
        var observedCount = toNumber(observed[key]);
        if (observedCount !== null) single[key] = observedCount;
      }
      return {
        requested: requested,
        counts: single,
        fontRendered: observed.font_rendered === true,
        examples: Array.isArray(observed.examples) ? observed.examples : []
      };
    }
    // Schema map shape: { native_label: n, outline_curve_or_mesh: n, ... }
    var counts = {};
    var keys = Object.keys(observed);
    for (var i = 0; i < keys.length; i++) {
      var n = toNumber(observed[keys[i]]);
      if (n !== null) counts[keys[i]] = n;
    }
    if (!Object.keys(counts).length) return null;
    return { requested: requested, counts: counts, fontRendered: null, examples: [] };
  }

  var MODE_ENTITY_KEYS = {
    labels: ['label', 'labels', 'native_label', 'dxf_text'],
    '3d_text': ['3d_text', 'native_3d_text'],
    glyphs: ['glyphs', 'outline_curve_or_mesh', 'outlines'],
    geometry: ['geometry', 'raw_geometry_edges', 'fallback_geometry']
  };

  function verificationMatchesMode(verification, mode) {
    var wanted = MODE_ENTITY_KEYS[mode];
    if (!wanted) return null;
    var matched = 0;
    var total = 0;
    var keys = Object.keys(verification.counts);
    for (var i = 0; i < keys.length; i++) {
      var count = verification.counts[keys[i]];
      total += count;
      if (wanted.indexOf(keys[i]) >= 0) matched += count;
    }
    if (total === 0) return null;
    return { matched: matched, total: total, clean: matched === total };
  }

  function isReadyCheck(report) {
    return report && typeof report.schema === 'string' && report.schema.indexOf('bcs.ready_check/') === 0;
  }

  function isResumableImportReport(report) {
    return Boolean(report && typeof report.schema === 'string' && /^bcs\.resumable_import_report\/1\.\d+$/.test(report.schema));
  }

  function isPositiveIntArray(value) {
    if (!Array.isArray(value)) return false;
    for (var i = 0; i < value.length; i++) {
      var n = value[i];
      if (typeof n !== 'number' || !isFinite(n) || Math.floor(n) !== n || n < 1) return false;
    }
    return true;
  }

  function formatPageList(pages) {
    if (!Array.isArray(pages) || !pages.length) return 'None';
    if (pages.length <= 12) return pages.join(', ');
    return pages.slice(0, 10).join(', ') + ', ... (' + pages.length + ' total)';
  }

  function truncateText(value, maxLen) {
    var text = String(value || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    return text.length > maxLen ? text.slice(0, maxLen - 3) + '...' : text;
  }

  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  // Native-attempt font evidence is separate from final delivery evidence.
  // A verified Unicode asset can still be followed by a missing Romans font
  // or an unsuccessful layout check (LibreCAD importer e4f089b).
  var LIBRECAD_NOT_FOUND_REASON = 'no resolved LibreCAD executable';
  function libreCADNativeTextEvidence(report) {
    var out = { notFound: false, fontFound: false, fontUnusable: false, romansUnavailable: false, reasons: [], moreReasons: 0 };
    var items = getPath(report, ['extra', 'text_representation_delivery', 'items']);
    if (!Array.isArray(items)) return out;
    items.forEach(function(item) {
      if (!isRecord(item) || !Array.isArray(item.attempts)) return;
      item.attempts.forEach(function(attempt) {
        if (!isRecord(attempt) || attempt.attempted_representation !== 'text') return;
        var evidence = isRecord(attempt.evidence) ? attempt.evidence : {};
        var reason = typeof attempt.reason === 'string'
          ? attempt.reason.replace(/^_?[A-Za-z]*(?:Impossible|Error|Exception):\s*/, '').trim() : '';
        var resolution = typeof evidence.librecad_lff_resolution_reason === 'string' ? evidence.librecad_lff_resolution_reason : '';
        if ((reason + ' ' + resolution).indexOf('executable-bound Romans is unavailable') >= 0) out.romansUnavailable = true;
        var asset = model3dTriState(evidence.librecad_lff_asset_verified);
        if (asset === true) {
          out.fontFound = true;
        } else if (asset === false) {
          if (model3dTriState(evidence.librecad_parent_installation_verified) === false ||
              (reason + ' ' + resolution).indexOf(LIBRECAD_NOT_FOUND_REASON) >= 0) {
            out.notFound = true;
          } else {
            out.fontUnusable = true;
          }
        }
        if (!reason || attempt.outcome === 'verified') return;
        if (reason.length > 160) reason = reason.slice(0, 157) + '...';
        if (out.reasons.indexOf(reason) >= 0) return;
        if (out.reasons.length < 3) out.reasons.push(reason);
        else out.moreReasons += 1;
      });
    });
    // One asset was found; this does not prove all required fonts are usable.
    if (out.fontFound) { out.notFound = false; out.fontUnusable = false; }
    if (out.notFound) out.fontUnusable = false;
    return out;
  }

  function libreCADFinalTextEvidence(report) {
    var items = getPath(report, ['extra', 'text_representation_delivery', 'items']);
    if (!Array.isArray(items) || !items.length) {
      return { needsReview: true, summary: 'This report does not record each text item\'s final delivery. The final representation and its verification are unknown.' };
    }
    var counts = { glyphs: 0, geometry: 0, raster: 0, text: 0, none: 0, unknown: 0 };
    var verified = 0, degraded = 0, dropped = 0;
    items.forEach(function(item) {
      if (!isRecord(item)) { counts.unknown++; return; }
      var mode = typeof item.final_representation === 'string' ? normalizeModeName(item.final_representation) : '';
      var known = ['glyphs', 'geometry', 'raster', 'text', 'labels', '3d_text'].indexOf(mode) >= 0;
      if (!mode || mode === 'none') counts.none++;
      else if (mode === 'labels' || mode === '3d_text') counts.text++;
      else if (known) counts[mode]++;
      else counts.unknown++;
      var isDegraded = model3dTriState(item.degraded) === true;
      var isDropped = model3dTriState(item.dropped) === true;
      if (isDegraded) degraded++;
      if (isDropped) dropped++;
      if (known && !isDegraded && !isDropped && model3dTriState(item.verified) === true) verified++;
    });
    var labels = { glyphs: 'glyph outline item(s)', geometry: 'raw outline geometry item(s)', raster: 'image item(s)', text: 'native text item(s)', none: 'item(s) with no final representation', unknown: 'item(s) with an unknown final representation' };
    var parts = Object.keys(counts).filter(function(key) { return counts[key] > 0; }).map(function(key) {
      return counts[key] + ' ' + labels[key];
    });
    var unverified = items.length - verified;
    return {
      needsReview: unverified > 0 || degraded > 0 || dropped > 0,
      summary: 'Recorded final text delivery: ' + parts.join(', ') + '. ' + verified + ' item(s) reported verified; ' +
        unverified + ' unverified or without usable verification; ' + degraded + ' degraded; ' + dropped +
        ' dropped. Check flagged items against the PDF; these counts do not certify their appearance.'
    };
  }

  function importOutcome(report) {
    // The shared bcs.import_report writers use extra.result_status/result.status.
    // FreeCAD failures carry a message; Blender can carry delivery-detail maps.
    var failure = firstValue(report, [
      ['extra', 'terminal_failure'], ['terminal_failure'],
      ['extra', 'open_failure']
    ]);
    var state = '';
    var rank = 0;
    var reported = [];
    [['extra', 'result_status'], ['result', 'status'], ['result_status'], ['status']].forEach(function(path) {
      var raw = getPath(report, path);
      if (raw === undefined || raw === null || raw === '') return;
      var value = typeof raw === 'string' ? raw.trim().toLowerCase() : 'invalid status';
      if (!value) return;
      reported.push(value);
      var candidate = '';
      var priority = 0;
      if (['failed', 'error', 'failure', 'aborted'].indexOf(value) >= 0) {
        candidate = 'failed'; priority = 4;
      } else if (value === 'cancelled' || value === 'canceled') {
        candidate = 'cancelled'; priority = 3;
      } else if (['incomplete', 'pending', 'pending_export', 'partial'].indexOf(value) >= 0) {
        candidate = 'incomplete'; priority = 2;
      } else if (['success', 'succeeded', 'complete', 'completed', 'ok', 'pass'].indexOf(value) < 0) {
        candidate = 'unknown'; priority = 1;
      }
      if (priority > rank) { state = candidate; rank = priority; }
    });
    if (failure !== undefined && rank < 2) state = 'failed';
    return {
      state: state,
      reported: reported.join(', '),
      failure: failure === undefined ? '' : (isRecord(failure) && typeof failure.message === 'string'
        ? failure.message : (typeof failure === 'string' ? failure : JSON.stringify(failure)))
    };
  }

  function reportValidationError(report) {
    if (!isRecord(report)) return 'Report JSON must be an object.';
    if (isReadyCheck(report)) {
      if (!Array.isArray(report.checks) || !report.checks.length ||
          ['pass', 'warn', 'fail'].indexOf(report.status) < 0 ||
          report.checks.some(function(check) {
            return !isRecord(check) || ['pass', 'warn', 'fail', 'skip'].indexOf(check.status) < 0;
          })) return 'Ready Check JSON must include a valid status and checks.';
      return '';
    }
    if (isResumableImportReport(report)) {
      var resWarnings = report.warnings === undefined ? 0 : toNumber(report.warnings);
      if (typeof report.result !== 'string' || !report.result.trim() ||
          !isPositiveIntArray(report.pages_requested) || !report.pages_requested.length ||
          !isPositiveIntArray(report.pages_certified) ||
          (report.pages_degraded !== undefined && !isPositiveIntArray(report.pages_degraded)) ||
          (report.page_reports !== undefined && (!Array.isArray(report.page_reports) ||
            report.page_reports.some(function(item) { return typeof item !== 'string'; }))) ||
          resWarnings === null || resWarnings < 0) {
        return 'Resumable import report JSON must include a valid result, pages_requested, and pages_certified.';
      }
      return '';
    }
    var hasSchema = report.schema !== undefined;
    if (hasSchema && (typeof report.schema !== 'string' || !/^bcs\.import_report\/1\.\d+$/.test(report.schema))) {
      return 'This JSON is not a supported import report or Ready Check. Choose import_report.json.';
    }
    // Keep the older app/application/host + result/summary shapes usable.
    // A schema name or host name alone is not evidence of an import result.
    var outcome = importOutcome(report);
    var count = resultNumber(report, [
      'pages', 'page_count', 'geometry', 'entities', 'primitives', 'edges',
      'text', 'texts', 'text_items', 'text_entities', 'images', 'image_count', 'layers'
    ]);
    var hasEvidence = (count !== null && count >= 0) || outcome.reported !== '' || outcome.failure !== '';
    var host = detectHost(report);
    var hasIdentity = host !== 'Unknown host' && host !== '[object Object]';
    if (!hasEvidence || (!hasSchema && !hasIdentity)) {
      return 'No recognizable import result was found. Choose an import report or Ready Check JSON file.';
    }
    return '';
  }

  function analyzeReadyCheck(report) {
    clearNode(metrics);
    clearNode(findings);
    clearNode(actions);
    var checks = Array.isArray(report.checks) ? report.checks : [];
    var counts = { pass: 0, warn: 0, fail: 0, skip: 0 };
    checks.forEach(function(check) {
      var state = String((check && check.status) || '').toLowerCase();
      if (counts[state] !== undefined) counts[state]++;
    });
    var effectiveStatus = report.status === 'fail' || counts.fail ? 'fail' :
      (report.status === 'warn' || counts.warn ? 'warn' : 'pass');
    metric('Product', report.product);
    metric('Version', report.version);
    metric('Host', getPath(report, ['host', 'name']));
    metric('Status', effectiveStatus);
    metric('Checks passed', counts.pass + '/' + checks.length);
    if (counts.warn) metric('Warnings', counts.warn);
    if (counts.fail) metric('Failures', counts.fail);
    checks.forEach(function(check) {
      if (!check || check.status === 'pass') return;
      addListItem(findings, '[' + String(check.status).toUpperCase() + '] ' + safeText(check.id) + ': ' + safeText(check.message));
    });
    if (!findings.childNodes.length) addListItem(findings, effectiveStatus === 'pass'
      ? 'All ready checks passed.'
      : 'The overall Ready Check status needs review, although the listed checks passed.');
    var hints = Array.isArray(report.repair_hints) ? report.repair_hints : [];
    hints.forEach(function(hint) {
      if (hint) addListItem(actions, safeText(hint.summary) + ' — ' + safeText(hint.action));
    });
    if (!actions.childNodes.length) addListItem(actions, effectiveStatus === 'pass'
      ? 'No repair actions needed. Attach this Ready Check to human confirmation test runs.'
      : 'Review the reported status and any failed or warning checks, then run Ready Check again.');
    var level = effectiveStatus === 'pass' ? 'ok' : (effectiveStatus === 'warn' ? 'warn' : 'risk');
    setStatus(level, effectiveStatus === 'pass' ? 'Ready' : (effectiveStatus === 'warn' ? 'Review' : 'Not Ready'));
    title.textContent = 'Ready Check — ' + safeText(report.product);
    var lines = [
      'BlueCollar-Systems Ready Check Summary',
      'Product: ' + safeText(report.product),
      'Version: ' + safeText(report.version),
      'Host: ' + safeText(getPath(report, ['host', 'name'])),
      'Status: ' + effectiveStatus,
      'Checks: ' + counts.pass + ' pass / ' + counts.warn + ' warn / ' + counts.fail + ' fail / ' + counts.skip + ' skip'
    ];
    if (effectiveStatus !== report.status) lines.push('Reported status: ' + report.status);
    support.textContent = lines.join('\n');
    emailLink.href = 'mailto:support@bluecollar-systems.com?subject=' +
      encodeURIComponent('Ready Check review') +
      '&body=' + encodeURIComponent(support.textContent);
    output.classList.remove('hidden');
  }

  function analyzeResumableReport(report) {
    clearNode(metrics);
    clearNode(findings);
    clearNode(actions);

    var host = detectHost(report);
    var rawResult = String(report.result || '').trim().toLowerCase();
    var outcomeState = '';
    var resultDisplay = safeText(report.result);
    if (['complete', 'completed', 'success', 'succeeded', 'ok', 'pass'].indexOf(rawResult) >= 0) {
      resultDisplay = 'Complete';
    } else if (rawResult === 'cancelled' || rawResult === 'canceled') {
      outcomeState = 'cancelled';
      resultDisplay = 'Cancelled';
    } else if (['failed', 'error', 'failure', 'aborted'].indexOf(rawResult) >= 0) {
      outcomeState = 'failed';
      resultDisplay = 'Failed';
    } else if (['incomplete', 'pending', 'pending_export', 'partial'].indexOf(rawResult) >= 0) {
      outcomeState = 'incomplete';
      resultDisplay = 'Incomplete';
    } else {
      outcomeState = 'unknown';
    }

    var pagesRequested = report.pages_requested;
    var pagesCertified = report.pages_certified;
    var pagesDegraded = Array.isArray(report.pages_degraded) ? report.pages_degraded : [];
    var completedSet = {};
    pagesCertified.forEach(function(p) { completedSet[p] = true; });
    pagesDegraded.forEach(function(p) { completedSet[p] = true; });
    var pagesSkipped = pagesRequested.filter(function(p) { return !completedSet[p]; });

    var pageReports = Array.isArray(report.page_reports)
      ? report.page_reports.filter(function(p) { return typeof p === 'string' && p.trim() !== ''; })
      : [];

    var degradedItems = Array.isArray(report.text_items_degraded) ? report.text_items_degraded : [];
    var degradedTotal = toNumber(report.text_items_degraded_total);
    if (degradedTotal === null) degradedTotal = degradedItems.length;
    var degradedTruncated = report.text_items_degraded_truncated === true;

    var searchBlock = isRecord(report.searchable_text_companions) ? report.searchable_text_companions : null;
    var searchEnabled = searchBlock ? model3dTriState(searchBlock.enabled) : null;
    var searchWritten = searchBlock ? (toNumber(searchBlock.written) || 0) : 0;
    var searchNotRep = searchBlock ? (toNumber(searchBlock.not_representable) || 0) : 0;
    var searchFailed = searchBlock ? (toNumber(searchBlock.failed) || 0) : 0;
    var searchMismatch = searchBlock ? (toNumber(searchBlock.mismatch) || 0) : 0;
    var searchLayers = searchBlock && Array.isArray(searchBlock.layers)
      ? searchBlock.layers.filter(function(l) { return typeof l === 'string' && l.trim() !== ''; })
      : [];
    var searchWarnings = searchFailed + searchMismatch;

    var r12Block = isRecord(report.pictures_omitted_r12) ? report.pictures_omitted_r12 : null;
    var r12Rows = r12Block && Array.isArray(r12Block.pages) ? r12Block.pages : [];
    var r12Pictures = r12Block ? toNumber(r12Block.pictures) : null;
    var r12RowSum = 0;
    var r12PageMap = {};
    var r12PageNums = [];
    r12Rows.forEach(function(row) {
      if (!isRecord(row)) return;
      var count = toNumber(row.pictures) || 0;
      r12RowSum += count;
      var rawPage = row.source_page_number !== undefined
        ? row.source_page_number
        : (row.page !== undefined ? row.page : row.page_number);
      var pg = toNumber(rawPage);
      if (pg !== null && !r12PageMap[pg]) {
        r12PageMap[pg] = true;
        r12PageNums.push(pg);
      }
    });
    r12PageNums.sort(function(a, b) { return a - b; });
    if (r12Pictures === null || r12RowSum > r12Pictures) r12Pictures = r12RowSum;

    var clipBlock = isRecord(report.clip_fill_delivery) ? report.clip_fill_delivery : null;
    var clipDropped = clipBlock ? (toNumber(clipBlock.dropped) || 0) : 0;
    var clipApprox = clipBlock ? (toNumber(clipBlock.approximated) || 0) : 0;
    var clipWarnings = clipDropped + clipApprox;

    var glyphBlock = isRecord(report.text_glyph_codes) ? report.text_glyph_codes : null;
    var glyphUnproven = glyphBlock ? (toNumber(glyphBlock.unproven) || 0) : 0;
    var glyphRecovered = glyphBlock ? (toNumber(glyphBlock.recovered) || 0) : 0;

    var derivedWarnings = degradedTotal + searchWarnings + r12Pictures + clipWarnings + glyphUnproven;
    var warningsReported = toNumber(report.warnings);
    var warningsCount = warningsReported !== null ? Math.max(warningsReported, derivedWarnings) : derivedWarnings;

    var resolvedScale = isRecord(report.resolved_scale) ? report.resolved_scale : null;
    var scaleFactor = resolvedScale ? toNumber(resolvedScale.factor) : null;
    var scaleConfidence = resolvedScale ? toNumber(resolvedScale.confidence) : null;
    var scaleNotation = resolvedScale && typeof resolvedScale.notation === 'string' ? resolvedScale.notation.trim() : '';
    var scaleSource = resolvedScale && typeof resolvedScale.source === 'string' ? resolvedScale.source.trim() : '';
    var scaleFallback = resolvedScale && typeof resolvedScale.fallback_reason === 'string' ? resolvedScale.fallback_reason.trim() : '';
    var scaleTrusted = Boolean(
      resolvedScale && scaleFactor !== null && scaleFactor > 0 &&
      scaleConfidence !== null && scaleConfidence >= 0.70 &&
      scaleFallback !== 'no_scale_detected'
    );
    var scaleMetric = 'None detected';
    if (scaleTrusted) {
      scaleMetric = scaleNotation ? (scaleNotation + ' (factor ' + scaleFactor + ')') : ('Factor ' + scaleFactor);
    } else if (resolvedScale && scaleFallback !== 'no_scale_detected' && (scaleNotation || scaleFactor !== null)) {
      scaleMetric = 'Unverified (' + (scaleNotation || ('factor ' + scaleFactor)) + ')';
    }

    metric('Host', host);
    metric('Report type', 'Resumable summary');
    metric('Result', resultDisplay);
    metric('Pages requested', pagesRequested.length);
    metric('Pages certified', pagesCertified.length);
    metric('Pages degraded', pagesDegraded.length);
    metric('Pages skipped', pagesSkipped.length);
    metric('Warnings', warningsCount);
    metric('Resolved scale', scaleMetric);
    if (pageReports.length) metric('Page reports', pageReports.length);

    var severity = 'ok';
    var heading = 'Resumable Import Looks Healthy';

    if (pagesSkipped.length === 0 && pagesDegraded.length === 0 && warningsCount === 0 && !outcomeState) {
      addListItem(findings, 'All ' + pagesRequested.length + ' requested page(s) completed and were certified with 0 warnings (pages: ' + formatPageList(pagesRequested) + ').');
    } else {
      addListItem(findings, 'Page summary: ' + pagesRequested.length + ' requested, ' + pagesCertified.length + ' certified, ' + pagesDegraded.length + ' degraded, ' + pagesSkipped.length + ' skipped/unfinished.');
    }

    if (pagesSkipped.length > 0) {
      if (!outcomeState) {
        severity = severity === 'ok' ? 'warn' : severity;
        heading = 'Resumable Import Has Unfinished Pages';
      }
      addListItem(findings, 'Skipped or unfinished page(s): ' + formatPageList(pagesSkipped) + ' (' + pagesSkipped.length + ' of ' + pagesRequested.length + ' requested).');
      addListItem(actions, 'Run Convert / Resume again with the same PDF and options to finish the remaining page(s) (' + formatPageList(pagesSkipped) + ') without re-converting already-certified pages.');
    }

    if (pagesDegraded.length > 0 || degradedTotal > 0) {
      severity = severity === 'ok' ? 'warn' : severity;
      if (heading === 'Resumable Import Looks Healthy') heading = 'Resumable Import Has Degraded Pages';
      addListItem(findings, 'Degraded text: ' + degradedTotal + ' text item(s) could not be certified' +
        (pagesDegraded.length ? ' on page(s) ' + formatPageList(pagesDegraded) + ' (exported, NOT certified)' : '') +
        (degradedTruncated ? ' (item list truncated in summary)' : '') + '.');
      var shownDegraded = 0;
      for (var di = 0; di < degradedItems.length && shownDegraded < 3; di++) {
        var item = degradedItems[di];
        if (!isRecord(item)) continue;
        var detail = 'Degraded item (page ' + safeText(item.page) + '): delivered as ' + safeText(item.delivered);
        if (item.proof_class) detail += ' [' + safeText(item.proof_class) + ']';
        if (item.reason_code) detail += ' — ' + safeText(item.reason_code);
        var reasonMsg = truncateText(item.reason, 120);
        if (reasonMsg) detail += ': ' + reasonMsg;
        addListItem(findings, detail + '.');
        shownDegraded++;
      }
      addListItem(actions, 'Check degraded text items against the source PDF' +
        (pagesDegraded.length ? ' on page(s) ' + formatPageList(pagesDegraded) : '') +
        ' (look for raster patches or visible fallback text on layer P###_TEXT_DEGRADED, and verify no dimension values were dropped).');
    }

    if (r12Pictures > 0) {
      severity = severity === 'ok' ? 'warn' : severity;
      if (heading === 'Resumable Import Looks Healthy') heading = 'Resumable Import Needs Review';
      addListItem(findings, 'DXF R12 picture omission: ' + r12Pictures + ' picture(s) were left out because DXF R12 cannot hold images' +
        (r12PageNums.length ? ' on page(s) ' + formatPageList(r12PageNums) : '') +
        '; outline placeholders were placed on layer P###_PICTURES_OMITTED_R12.');
      addListItem(actions, 'Choose DXF R2010 (default) or R2000+ instead of R12 and convert again if you need embedded pictures or shaded/raster regions kept in the drawing.');
    }

    if (searchBlock) {
      if (searchWarnings > 0) {
        severity = severity === 'ok' ? 'warn' : severity;
        if (heading === 'Resumable Import Looks Healthy') heading = 'Resumable Import Needs Review';
        addListItem(findings, 'Searchable text companions: ' + searchWritten + ' written, ' + searchFailed + ' failed, ' + searchMismatch + ' verification mismatch(es)' +
          (searchNotRep > 0 ? ', ' + searchNotRep + ' not representable in DXF TEXT' : '') + '.');
        addListItem(actions, 'Inspect the matching page report in the _resume folder to see which text strings had failed or mismatched hidden search companions on P###_TEXT_SEARCH.');
      } else if (searchEnabled === true) {
        addListItem(findings, 'Searchable text companions enabled: ' + searchWritten + ' hidden string(s) written' +
          (searchNotRep > 0 ? ' (' + searchNotRep + ' skipped as not representable in DXF TEXT)' : '') +
          (searchLayers.length ? ' across ' + searchLayers.length + ' frozen search layer(s) (prefixed page_NNNN$0$ in the assembled DXF).' : '.'));
      } else if (searchEnabled === false) {
        addListItem(findings, 'Searchable text companions (P###_TEXT_SEARCH) were not enabled for these pages.');
      }
    }

    if (clipWarnings > 0) {
      severity = severity === 'ok' ? 'warn' : severity;
      if (heading === 'Resumable Import Looks Healthy') heading = 'Resumable Import Needs Review';
      addListItem(findings, 'Clipped fills: ' + clipDropped + ' dropped and ' + clipApprox + ' approximated across the converted pages.');
      addListItem(actions, 'Visually verify shaded or clipped fill areas against the source PDF and check the per-page reports in the _resume folder for clipped-fill details.');
    }

    if (glyphUnproven > 0) {
      severity = severity === 'ok' ? 'warn' : severity;
      if (heading === 'Resumable Import Looks Healthy') heading = 'Resumable Import Needs Review';
      addListItem(findings, 'Raw glyph-code text: ' + glyphUnproven + ' span(s) had unproven glyph-code mappings' +
        (glyphRecovered > 0 ? ' (' + glyphRecovered + ' span(s) recovered)' : '') + '.');
      addListItem(actions, 'Verify text strings on affected pages against the PDF where fonts used custom or missing Unicode maps.');
    } else if (glyphRecovered > 0) {
      addListItem(findings, 'Raw glyph-code recovery succeeded for ' + glyphRecovered + ' span(s) with 0 unproven spans.');
    }

    if (warningsCount > 0) {
      severity = severity === 'ok' ? 'warn' : severity;
      if (heading === 'Resumable Import Looks Healthy') heading = 'Resumable Import Needs Review';
      if (derivedWarnings === 0) {
        addListItem(findings, 'The resumable summary recorded ' + warningsCount + ' warning(s). Open the per-page reports in the _resume folder for item-level details.');
      }
    }

    if (scaleTrusted) {
      addListItem(findings, 'Drawing scale found: ' + (scaleNotation || ('factor ' + scaleFactor)) +
        ' (' + Math.round(scaleConfidence * 100) + '% confidence, factor ' + scaleFactor +
        (scaleSource ? ', source: ' + scaleSource : '') +
        '). The DXF stays at paper size times your Scale setting; enter ' + scaleFactor + ' in Scale to draw at real size.');
    } else if (resolvedScale && scaleFallback !== 'no_scale_detected' && (scaleNotation || scaleFactor !== null || scaleConfidence !== null)) {
      addListItem(findings, 'Drawing scale was not confirmed' +
        (scaleNotation ? ' (' + scaleNotation + ')' : '') +
        (scaleConfidence !== null ? ' at ' + Math.round(scaleConfidence * 100) + '% confidence' : '') +
        (scaleFallback ? ' (' + scaleFallback + ')' : '') +
        '. Treat the scale as unknown and check a known dimension in LibreCAD.');
    } else {
      addListItem(findings, 'No confirmed drawing scale was detected on the sheet(s). Spot-check a known dimension in LibreCAD.');
    }

    if (pageReports.length > 0) {
      addListItem(findings, 'Per-page reports recorded: ' + pageReports.length + ' file(s) in the _resume folder (this summary merges counts across pages).');
    }

    addListItem(actions, 'For per-page mode choices, geometry counts, font reasons, or text delivery details, open the individual page_reports JSON files inside the _resume folder (next to your output DXF) and load one into Report Doctor.');

    if (severity === 'ok' && !outcomeState) {
      addListItem(actions, 'Spot-check scale, layers, text placement, and a few known dimensions against the source PDF in LibreCAD.');
    }

    // Apply terminal result last so advisory warnings never downgrade it.
    var outcomeLabels = { failed: 'Failed', cancelled: 'Cancelled', incomplete: 'Incomplete', unknown: 'Review' };
    if (outcomeState) {
      severity = outcomeState === 'unknown' ? 'warn' : 'risk';
      heading = outcomeState === 'unknown' ? 'Resumable Import Status Needs Review' : 'Resumable Import ' + outcomeLabels[outcomeState];
      addListItem(findings, 'Import result: ' + outcomeLabels[outcomeState] + ' (reported result: ' + safeText(report.result) + ').');
      addListItem(actions, 'This resumable report does not establish a completed import. Review the recorded result and unfinished pages before using the DXF.');
    }

    if (severity === 'ok') setStatus('ok', 'Healthy');
    if (severity === 'warn') setStatus('warn', 'Review');
    if (severity === 'risk') setStatus('risk', 'High Review');
    if (outcomeState) setStatus(severity, outcomeLabels[outcomeState]);
    title.textContent = heading;

    var supportLines = [
      'BlueCollar-Systems Resumable Import Report Summary',
      'Schema: ' + safeText(report.schema),
      'Host: ' + safeText(host),
      'Import result: ' + (outcomeState ? outcomeLabels[outcomeState] : resultDisplay),
      outcomeState ? 'Reported result: ' + safeText(report.result) : null,
      'Pages requested: ' + pagesRequested.length + ' (' + formatPageList(pagesRequested) + ')',
      'Pages certified: ' + pagesCertified.length + (pagesCertified.length ? ' (' + formatPageList(pagesCertified) + ')' : ''),
      'Pages degraded: ' + pagesDegraded.length + (pagesDegraded.length ? ' (' + formatPageList(pagesDegraded) + ')' : ''),
      'Pages skipped: ' + pagesSkipped.length + (pagesSkipped.length ? ' (' + formatPageList(pagesSkipped) + ')' : ''),
      'Warnings: ' + safeText(warningsCount),
      'Resolved scale: ' + (scaleTrusted
        ? (scaleNotation || ('factor ' + scaleFactor)) + ' (factor ' + scaleFactor + ', ' + Math.round(scaleConfidence * 100) + '% confidence)'
        : scaleMetric),
      'Degraded text items: ' + safeText(degradedTotal) + (degradedTruncated ? ' (truncated)' : ''),
      searchBlock ? ('Searchable text companions: ' + searchWritten + ' written / ' + searchNotRep + ' not representable / ' + searchFailed + ' failed / ' + searchMismatch + ' mismatch') : null,
      'Pictures omitted (R12): ' + safeText(r12Pictures),
      clipBlock ? ('Clipped fills: ' + clipDropped + ' dropped / ' + clipApprox + ' approximated') : null,
      glyphBlock ? ('Raw glyph codes: ' + glyphUnproven + ' unproven / ' + glyphRecovered + ' recovered') : null,
      'Page reports listed: ' + pageReports.length + ' (see _resume folder for per-page details)',
      '',
      'Notes:',
      '- Attach screenshots of the source PDF and imported result.',
      '- Include the matching per-page report from the _resume folder for page-specific issues.',
      '- Do not send confidential PDFs unless you are comfortable sharing them.'
    ];
    support.textContent = supportLines.filter(function(l) {
      return l !== null && l !== undefined;
    }).join('\n');
    emailLink.href = 'mailto:support@bluecollar-systems.com?subject=' +
      encodeURIComponent('PDF importer resumable report review') +
      '&body=' + encodeURIComponent(support.textContent);
    output.classList.remove('hidden');
    renderTagsTable(parseBootstrapInput());
  }

  function setStatus(level, label) {
    status.className = 'doctor-pill doctor-pill-' + level;
    status.textContent = label;
  }

  function analyze(report) {
    if (isReadyCheck(report)) {
      analyzeReadyCheck(report);
      return;
    }
    if (isResumableImportReport(report)) {
      analyzeResumableReport(report);
      return;
    }
    var host = detectHost(report);
    var version = detectVersion(report);
    var buildStamp = detectBuildStamp(report);
    var requestedMode = detectRequestedMode(report);
    var resolvedMode = detectResolvedMode(report);
    var textMode = detectTextMode(report);
    var pages = resultNumber(report, ['pages', 'page_count']);
    if (pages === null) pages = toNumber(getPath(report, ['input', 'pages']));
    var geometry = resultNumber(report, ['geometry', 'entities', 'primitives', 'edges']);
    var images = resultNumber(report, ['images', 'image_count']);
    if (images === null && report.extra && report.extra.embedded_images !== undefined && report.extra.embedded_images !== null) {
      var embedded = report.extra.embedded_images;
      if (typeof embedded === 'number') {
        images = embedded;
      } else if (Array.isArray(embedded)) {
        images = embedded.length;
      }
    }
    var layers = resultNumber(report, ['layers', 'layer_count']);
    var totalMs = detectTotalMs(report);
    var text = collectTextBreakdown(report);
    var usedFallback = fallbackUsed(report);
    var outcome = importOutcome(report);
    var reason = fallbackReason(report);
    var renderer = rendererSummary(report);
    var normalizedTextMode = normalizeModeName(textMode);

    clearNode(metrics);
    clearNode(findings);
    clearNode(actions);

    metric('Host', host);
    metric('Version', version);
    if (buildStamp) metric('Build stamp', buildStamp);
    metric('Requested mode', requestedMode);
    metric('Resolved mode', resolvedMode || requestedMode);
    metric('Text mode', textMode);
    metric('Pages', pages);
    metric('Geometry', geometry);
    metric('Text items', text.total);
    if (text.labels !== null) metric('Labels', text.labels);
    if (text.text3d !== null) metric('3D text', text.text3d);
    if (text.outlines !== null) metric('Text outlines', text.outlines);
    metric('Images', images);
    metric('Layers', layers);
    metric('Time', formatMs(totalMs));
    var severity = 'ok';
    var heading = 'Import Looks Healthy';
    var model3d = collectModel3d(report);
    var model3dIntent = collectModel3dIntent(report);
    var model3dIntentFeasible = model3dIntent ? model3dTriState(model3dIntent.feasible) : null;
    var model3dPlateCount = model3dIntent ? candidateCount(model3dIntent.plates || model3dIntent.plate_candidates || model3dIntent.plate_count) : 0;
    var model3dMemberCount = model3dIntent ? candidateCount(model3dIntent.members || model3dIntent.member_candidates || model3dIntent.member_count) : 0;
    var model3dIntentNote = model3dIntent ? model3dReason(model3dIntent) : undefined;
    if (model3d) {
      var m3dSupported = model3dTriState(model3d.supported);
      var m3dEnabled = model3dTriState(model3d.enabled);
      var m3dReason = model3dReason(model3d);
      var depthMm = toNumber(model3d.depth_mm);
      var facesExtruded = toNumber(model3d.faces_extruded);
      var solidsCreated = toNumber(model3d.solids_created);
      var solidCount = facesExtruded !== null ? facesExtruded : solidsCreated;

      metric('3D model supported', m3dSupported === null ? 'Unknown' : (m3dSupported ? 'Yes' : 'No'));
      metric('3D model enabled', m3dEnabled === null ? 'Unknown' : (m3dEnabled ? 'Yes' : 'No'));
      if (depthMm !== null) metric('Extrude depth (mm)', depthMm);
      if (facesExtruded !== null) metric('Faces extruded', facesExtruded);
      if (facesExtruded === null && solidsCreated !== null) metric('3D solids', solidsCreated);

      if (m3dSupported === false) {
        addListItem(findings, '3D model generation is not supported on this host' + (m3dReason ? ': ' + safeText(m3dReason) + '.' : '.'));
      } else if (m3dSupported === true) {
        if (m3dEnabled === true) {
          if (solidCount !== null && solidCount > 0) {
            addListItem(findings, 'Optional PDF-to-3D extrusion ran and created ' + solidCount + ' solid(s)' + (depthMm !== null ? ' at ' + depthMm + ' mm depth' : '') + '.');
          } else if (m3dReason) {
            severity = severity === 'ok' ? 'warn' : severity;
            addListItem(findings, '3D extrusion was enabled but produced no solids: ' + safeText(m3dReason) + '.');
            addListItem(actions, 'Check that the PDF has closed fill regions suitable for push/pull extrusion.');
          } else {
            addListItem(findings, '3D model extrusion was enabled for this import.');
          }
        } else if (m3dEnabled === false) {
          var offReason = m3dReason ? (' (' + safeText(m3dReason) + ')') : '';
          addListItem(findings, '3D model extrusion was available but not enabled' + offReason + '.');
          addListItem(actions, 'Enable extrude-to-3D in import options if you want closed PDF fills turned into solids.');
        }
      }
    }

    if (model3dIntent) {
      metric('3D intent evidence', model3dIntentFeasible === null ? 'Unknown' : (model3dIntentFeasible ? 'Yes' : 'No'));
      metric('Plate candidates', model3dPlateCount);
      metric('Member candidates', model3dMemberCount);
      if (model3dIntentFeasible === true) {
        addListItem(findings, '3D intent scan found plate/member evidence in the drawing text.');
      } else if (model3dIntentNote) {
        addListItem(findings, '3D intent scan did not find enough evidence: ' + safeText(model3dIntentNote) + '.');
      }
    }

    if (usedFallback) {
      severity = 'warn';
      heading = 'Fallback Was Used';
      addListItem(findings, 'The importer reported a fallback: ' + safeText(reason) + '.');
      addListItem(actions, 'Review the affected page visually. Fallbacks are often correct for scans or image-heavy drawings, but they reduce editability.');
    } else {
      addListItem(findings, 'No fallback was reported.');
    }

    // LibreCAD gets its own text advice. Its importer window (v1.0.105 and
    // later, see the LibreCAD README "Two text choices in the window") offers
    // "Exact look" (the default: words as outlines) and "Editable text
    // (LibreCAD font)". DXF has no label entity and LibreCAD is 2D, so Labels
    // and 3D Text are not recommended as ways to get editable words. Final
    // delivery is item-specific, including image/degraded/drop outcomes.
    // The window always uses Auto;
    // vector/raster/hybrid are command-line options.
    var isLibreCAD = String(host).toLowerCase().indexOf('librecad') >= 0;
    var editableTextBlock = isLibreCAD ? getPath(report, ['extra', 'editable_text']) : undefined;
    var editableTextChosen = isRecord(editableTextBlock) && model3dTriState(editableTextBlock.chosen) === true;
    var libreCADAdviceGiven = false;
    function addLibreCADEditableAdvice() {
      if (libreCADAdviceGiven || editableTextChosen) return;
      libreCADAdviceGiven = true;
      addListItem(actions, 'For words you can click and edit in LibreCAD, choose "Editable text (LibreCAD font)" in the importer window (importer v1.0.105 or later; on the command line, --editable-text). Words that pass its checks use LibreCAD\'s own font and need no outlines. The default, "Exact look", attempts the PDF\'s letter shapes as outlines. Labels and 3D Text are not ways to get native editable words in LibreCAD. Check the per-item report for the actual delivery and any image, degraded, or dropped items.');
    }

    if (String(resolvedMode || requestedMode || '').toLowerCase().indexOf('raster') >= 0) {
      severity = usedFallback ? 'risk' : 'warn';
      heading = 'Raster Output Needs Review';
      addListItem(findings, 'The resolved strategy appears to be Raster. Text and linework may be image pixels instead of editable CAD entities.');
      if (isLibreCAD) {
        addListItem(actions, 'If the source PDF is vector-based, check whether the report still resolves to Raster when you import it again. The LibreCAD importer window always uses Auto; to force Vector, use the command line with --mode vector.');
      } else {
        addListItem(actions, 'If the source PDF is vector-based, retry with Auto or Vector and check whether the report still resolves to Raster.');
      }
    }

    if (editableTextChosen) {
      var editableCount = toNumber(editableTextBlock.item_count);
      if (editableCount === 0) {
        if (severity === 'ok') {
          severity = 'warn';
          heading = 'Editable Text Was Not Delivered';
        }
        // A zero native count says nothing about final fallback fidelity.
        // Font evidence guides installation advice independently from each
        // item's recorded final delivery. "Locate LibreCAD..." is shown
        // after lookup or launch failure (gui.py). pdf2dxf.py, the CLI with
        // --editable-text, has no --librecad-exe and never reads the
        // remembered choice: it reads BCS_LIBRECAD_EXECUTABLE, then PATH and
        // Program Files (LibreCAD INSTALL.md, librecad_runtime.py). Since
        // LibreCAD v1.0.119, embedded TrueType fonts with measurable straight
        // stems work as native editable text; fallback happens for italic or
        // unmeasured TrueType, unembedded fonts, CID-keyed CFF, recognized
        // symbol fonts, and DXF R12.
        var lff = libreCADNativeTextEvidence(report);
        var noneEditable = '"Editable text (LibreCAD font)" was chosen, but no text came in as editable text';
        var reasonsText = lff.reasons.length
          ? ' Reasons in the import report: "' + lff.reasons.join('"; "') + '"' +
            (lff.moreReasons ? ' (and ' + lff.moreReasons + ' more)' : '') + '.'
          : '';
        var locateText = 'press "Locate LibreCAD..." in the importer window (it appears after the lookup fails) and pick LibreCAD.exe once; the choice is remembered. With pdf2dxf.py on the command line, set the BCS_LIBRECAD_EXECUTABLE environment variable to the full path of LibreCAD.exe instead';
        var againText = 'import the PDF again with "Editable text (LibreCAD font)" chosen';
        var causesText = 'In LibreCAD importer v1.0.119 and later, embedded TrueType fonts with measurable straight stems (such as standard Arial or Helvetica subsets) work as native editable text. Fallback still happens for italic or unmeasured TrueType fonts, unembedded fonts, CID-keyed CFF fonts, recognized symbol fonts, or DXF version R12.';
        if (lff.romansUnavailable) {
          if (severity !== 'risk') heading = 'LibreCAD Romans Font Unavailable';
          addListItem(findings, noneEditable + '. The native text attempt needs Romans from the selected LibreCAD installation, but the report says that font is unavailable. A verified Unicode font does not prove the required Romans font is usable.' + reasonsText);
          addListItem(actions, 'Repair or reinstall the selected LibreCAD installation so its executable-bound Romans font is available, then ' + againText + '. Review the reason for each word; another source or layout check may still prevent native text.');
        } else if (lff.notFound) {
          addListItem(findings, noneEditable + '. The import report says LibreCAD was not found, so LibreCAD\'s font was not found either: that font comes from your LibreCAD installation.' + reasonsText);
          addListItem(actions, 'Install LibreCAD, or if it is already installed, ' + locateText + '. Then ' + againText + '.');
        } else if (lff.fontFound) {
          addListItem(findings, noneEditable + '. LibreCAD\'s font was found for at least one attempt, but another font, source, or layout check prevented native editable text. The verified asset alone does not show that every required font was usable.' + reasonsText);
          addListItem(actions, causesText + ' For an R12 file, choose R2000 or later and import again. The import report gives the reason for each word; use that reason to distinguish a source limit from a font or installation problem.');
        } else if (lff.fontUnusable) {
          addListItem(findings, noneEditable + '. LibreCAD was found, but its font could not be used.' + reasonsText);
          addListItem(actions, 'Check the font path and installation binding named in the report; correct any BCS_LIBRECAD_UNICODE_LFF override. Repair or reinstall LibreCAD if an installation font is missing or damaged, then ' + againText + '.');
        } else {
          addListItem(findings, noneEditable + '.' + (reasonsText || ' This report does not record why for each word.'));
          addListItem(actions, 'If the importer said LibreCAD was not found, install LibreCAD or ' + locateText + ', then ' + againText + '. ' + causesText);
        }
        var delivery = libreCADFinalTextEvidence(report);
        addListItem(findings, delivery.summary);
        if (delivery.needsReview) {
          severity = severity === 'ok' ? 'warn' : severity;
          addListItem(actions, 'Review the final representation, verification, and any degraded or dropped text items before using this drawing. A zero editable-text count does not establish its appearance.');
        }
      } else {
        addListItem(findings, '"Editable text (LibreCAD font)" was chosen' +
          (editableCount !== null ? ': ' + editableCount + ' text item(s) came in as editable text' : '') +
          ' in LibreCAD\'s own font, so letter shapes differ from the PDF. Check the per-item report for the actual fallback and any image, degraded, or dropped text items.');
      }
    }

    if (normalizedTextMode === 'geometry' || normalizedTextMode === 'glyphs') {
      addListItem(findings, isLibreCAD
        ? 'Text was requested as outlines (Exact look, Glyphs or raw outlines), not editable text.'
        : 'Text was requested as visual geometry/outlines, not editable labels.');
      if (isLibreCAD) addLibreCADEditableAdvice();
      else addListItem(actions, 'Use Labels or 3D Text if the downstream workflow needs editable text.');
    } else if (normalizedTextMode === 'labels') {
      if (isLibreCAD) {
        addListItem(findings, 'Labels was requested. DXF has no label entity, so the importer follows its item-specific Text and fallback checks. Check the recorded final delivery; a Labels request does not prove editable words or exact outlines were delivered.');
        addLibreCADEditableAdvice();
      } else {
        addListItem(findings, 'Text was requested as editable labels where the host can support it.');
        if (text.outlines !== null && text.outlines > 0) {
          severity = severity === 'ok' ? 'warn' : severity;
          addListItem(findings, 'Some text appears to have landed as outlines/glyph geometry even though Labels mode was requested.');
          addListItem(actions, 'Compare the affected text against the PDF. Rotated, warped, clipped, or font-dependent spans may need outlines for visual accuracy.');
        }
      }
    } else if (normalizedTextMode === '3d_text' || normalizedTextMode === 'text3d') {
      addListItem(findings, 'Text was requested as 3D/extruded text where the host can support it.');
      if (text.labels !== null && text.labels > 0) {
        addListItem(findings, 'The report shows editable labels alongside 3D text. This can happen when a host preserves simple text differently from complex spans.');
      }
      // LibreCAD's own 3D Text finding and advice are added further down.
      if (!isLibreCAD) addListItem(actions, 'If table text or dimensions look misaligned, compare against Labels mode on the same page.');
    } else if (normalizedTextMode === 'text' && isLibreCAD && !editableTextChosen) {
      addListItem(findings, 'In LibreCAD a Text request without "Editable text" attempts outlines (the Exact look default). Check the per-item report for the actual final representation and its verification.');
      addLibreCADEditableAdvice();
    } else if (textMode === undefined) {
      addListItem(findings, 'No text mode was recorded. This may be an older report or a host adapter gap.');
      addListItem(actions, 'Update to the latest importer and include the full import report if you contact support.');
    }

    if (text.outlines !== null && text.outlines > 5000) {
      severity = severity === 'ok' ? 'warn' : severity;
      addListItem(findings, 'The report suggests a large amount of text/glyph geometry. Dense glyph pages can be slow and hard to edit.');
      if (isLibreCAD) {
        addLibreCADEditableAdvice();
      } else {
        addListItem(actions, 'Try Labels for editable text, or Raster/Hybrid when exact appearance matters more than editability.');
      }
    }

    if (geometry !== null && geometry > 100000) {
      severity = 'warn';
      addListItem(findings, 'Very high geometry count detected. Older PCs may slow down during import or viewport navigation.');
      addListItem(actions, 'Import fewer pages at a time and check whether hatches/text outlines are driving the geometry count.');
    }

    if (layers !== null && layers === 0) {
      addListItem(findings, 'No layer/tag/group count was recorded.');
      addListItem(actions, 'If the PDF has layers, enable layer matching or use the latest importer so layer telemetry is captured.');
    }

    if (renderer !== 'Unknown') {
      addListItem(findings, 'Text renderer evidence: ' + renderer + '.');
    }

    var verification = collectEntityVerification(report);
    var verificationParts = [];
    if (verification) {
      var typeKeys = Object.keys(verification.counts);
      for (var vi = 0; vi < typeKeys.length; vi++) {
        verificationParts.push(typeKeys[vi] + ': ' + verification.counts[typeKeys[vi]]);
      }
      metric('Verified text entities', verificationParts.join(', '));
      var match = verificationMatchesMode(verification, normalizeModeName(verification.requested || textMode));
      if (match === null) {
        addListItem(findings, 'Host reported actual text entity types: ' + verificationParts.join(', ') + '.');
      } else if (match.clean) {
        addListItem(findings, 'Verified: actual text entities match the requested ' + safeText(verification.requested || textMode) + ' mode (' + verificationParts.join(', ') + ').');
      } else {
        severity = severity === 'ok' ? 'warn' : severity;
        addListItem(findings, 'Text entity mismatch: requested ' + safeText(verification.requested || textMode) + ' but the host reports ' + verificationParts.join(', ') + '.');
        addListItem(actions, 'Compare the mismatched text against the PDF, and attach this report to any support request so the mismatch is machine-readable.');
      }
      if (verification.examples.length) {
        addListItem(findings, 'Verified entity examples: ' + verification.examples.slice(0, 3).join(' | '));
      }
    }

    var perfHint = firstValue(report, [['extra', 'performance_hint']]);
    if (perfHint) {
      addListItem(findings, 'Importer performance hint: ' + safeText(perfHint));
    }

    if (isLibreCAD && normalizedTextMode === '3d_text') {
      addListItem(findings, 'LibreCAD is 2D-only; a 3D Text request cannot establish native 3D text. The importer follows its item-specific flat Text and fallback checks; inspect the recorded final delivery and its verification.');
      addLibreCADEditableAdvice();
    }

    if (!actions.childNodes.length) {
      addListItem(actions, 'Spot-check scale, layers, text placement, and a few known dimensions against the source PDF.');
      addListItem(actions, 'If the visual result is wrong, retry the same page with a different text mode and include this report with screenshots.');
    }

    var humanSummary = firstValue(report, [['extra', 'human_summary'], ['human_summary']]);
    if (humanSummary && typeof humanSummary === 'string' && humanSummary.trim()) {
      var summaryItem = document.createElement('li');
      summaryItem.className = 'font-semibold text-blue-200';
      summaryItem.textContent = 'Importer summary: ' + humanSummary.trim();
      findings.insertBefore(summaryItem, findings.firstChild);
    }

    var interactiveFlags = firstValue(report, [['extra', 'pdf_interactive_flags'], ['pdf_interactive_flags']]);
    if (Array.isArray(interactiveFlags) && interactiveFlags.length) {
      addListItem(findings, 'Source PDF declares document scripting/actions (' +
        interactiveFlags.map(safeText).join(', ') +
        '). Importers never execute these; flagged for awareness.');
    }

    if (buildStamp) {
      addListItem(findings, 'Import build stamp: ' + safeText(buildStamp) + '.');
    }

    // Apply the terminal result last so advisory warnings never downgrade it.
    var outcomeLabels = { failed: 'Failed', cancelled: 'Cancelled', incomplete: 'Incomplete', unknown: 'Review' };
    if (outcome.state) {
      severity = outcome.state === 'unknown' ? 'warn' : 'risk';
      heading = outcome.state === 'unknown' ? 'Import Status Needs Review' : 'Import ' + outcomeLabels[outcome.state];
      addListItem(findings, 'Import result: ' + outcomeLabels[outcome.state] +
        (outcome.reported ? ' (reported status: ' + outcome.reported + ')' : '') + '.');
      if (outcome.failure) addListItem(findings, 'Failure details: ' + outcome.failure);
      addListItem(actions, 'This report does not establish a completed import. Review the recorded result and failure details before using the output.');
    }

    if (severity === 'ok') setStatus('ok', 'Healthy');
    if (severity === 'warn') setStatus('warn', 'Review');
    if (severity === 'risk') setStatus('risk', 'High Review');
    if (outcome.state) setStatus(severity, outcomeLabels[outcome.state]);
    title.textContent = buildStamp ? (heading + ' — ' + buildStamp) : heading;

    var supportLines = [
      'BlueCollar-Systems Import Report Summary',
      'Import result: ' + (outcome.state ? outcomeLabels[outcome.state] : (outcome.reported || 'Not reported')),
      outcome.state && outcome.reported ? 'Reported status: ' + outcome.reported : null,
      outcome.failure ? 'Failure details: ' + outcome.failure : null,
      (humanSummary && String(humanSummary).trim()) ? 'Summary: ' + String(humanSummary).trim() : null,
      'Host: ' + safeText(host),
      'Version: ' + safeText(version),
      'Build stamp: ' + safeText(buildStamp),
      'Requested mode: ' + safeText(requestedMode),
      'Resolved mode: ' + safeText(resolvedMode || requestedMode),
      'Text mode: ' + safeText(textMode),
      'Pages: ' + safeText(pages),
      'Geometry: ' + safeText(geometry),
      'Text items: ' + safeText(text.total),
      'Labels: ' + safeText(text.labels),
      '3D text: ' + safeText(text.text3d),
      'Text outlines/glyphs: ' + safeText(text.outlines),
      'Images: ' + safeText(images),
      'Layers: ' + safeText(layers),
      'Fallback: ' + (usedFallback ? 'Yes - ' + safeText(reason) : 'No'),
      'Text renderer: ' + renderer,
      'Verified text entities: ' + (verificationParts.length ? verificationParts.join(', ') : 'Not reported'),
      '3D model supported: ' + (model3d ? safeText(model3dTriState(model3d.supported) === null ? 'Unknown' : (model3dTriState(model3d.supported) ? 'Yes' : 'No')) : 'Not reported'),
      '3D model enabled: ' + (model3d ? safeText(model3dTriState(model3d.enabled) === null ? 'Unknown' : (model3dTriState(model3d.enabled) ? 'Yes' : 'No')) : 'Not reported'),
      'Extrude depth (mm): ' + (model3d && toNumber(model3d.depth_mm) !== null ? safeText(toNumber(model3d.depth_mm)) : 'Not reported'),
      'Solids/faces created: ' + (model3d && (toNumber(model3d.solids_created) !== null || toNumber(model3d.faces_extruded) !== null) ? safeText(toNumber(model3d.solids_created) !== null ? toNumber(model3d.solids_created) : toNumber(model3d.faces_extruded)) : 'Not reported'),
      '3D model note: ' + (model3d ? safeText(model3dReason(model3d)) : 'Not reported'),
      '3D intent evidence: ' + (model3dIntent ? safeText(model3dIntentFeasible === null ? 'Unknown' : (model3dIntentFeasible ? 'Yes' : 'No')) : 'Not reported'),
      '3D plate candidates: ' + (model3dIntent ? safeText(model3dPlateCount) : 'Not reported'),
      '3D member candidates: ' + (model3dIntent ? safeText(model3dMemberCount) : 'Not reported'),
      '3D intent note: ' + (model3dIntent ? safeText(model3dIntentNote) : 'Not reported'),
      'Performance hint: ' + safeText(perfHint),
      'Total time: ' + formatMs(totalMs),
      '',
      'Notes:',
      '- Attach screenshots of the source PDF and imported result.',
      '- Do not send confidential PDFs unless you are comfortable sharing them.'
    ];
    support.textContent = supportLines.filter(function(l) {
      return l !== null && l !== undefined;
    }).join('\n');
    emailLink.href = 'mailto:support@bluecollar-systems.com?subject=' +
      encodeURIComponent('PDF importer report review') +
      '&body=' + encodeURIComponent(support.textContent);
    output.classList.remove('hidden');
    renderTagsTable(parseBootstrapInput());
  }

  function parseAndAnalyze() {
    setError('');
    resetResult();
    var text = jsonInput.value.trim();
    if (!text) {
      // A parts file alone is a complete request: list its parts.
      if (hasBootstrapInput()) {
        renderTagsTable(parseBootstrapInput());
        return;
      }
      setError('Paste report JSON or choose a report file first. A parts file can also be listed on its own.', 'report');
      return;
    }
    var report;
    try {
      report = JSON.parse(text);
    } catch (_) {
      setError(looksLikePdfText(text) ? PDF_REPORT_ERROR : INVALID_REPORT_JSON_ERROR, 'report');
      return;
    }
    try {
      var validationError = reportValidationError(report);
      if (validationError) {
        setError(validationError, 'report');
        return;
      }
      analyze(report);
    } catch (_) {
      resetResult();
      setError(UNEXPECTED_REPORT_ERROR, 'report');
    }
  }

  if (fileInput) {
    fileInput.addEventListener('change', function() {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      var version = ++reportReadVersion;
      resetResult();
      setError('');
      if (isPdfFile(file)) {
        jsonInput.value = '';
        setError(PDF_REPORT_ERROR, 'report');
        return;
      }
      var reader = new FileReader();
      reader.onload = function() {
        if (version !== reportReadVersion) return;
        jsonInput.value = String(reader.result || '');
        parseAndAnalyze();
      };
      reader.onerror = function() {
        if (version !== reportReadVersion) return;
        setError('Could not read the selected file.', 'report');
      };
      reader.readAsText(file);
    });
  }

  analyzeButton.addEventListener('click', parseAndAnalyze);

  if (clearButton) {
    clearButton.addEventListener('click', function() {
      reportReadVersion += 1;
      bootstrapReadVersion += 1;
      jsonInput.value = '';
      if (fileInput) fileInput.value = '';
      if (bootstrapJsonInput) bootstrapJsonInput.value = '';
      if (bootstrapFileInput) bootstrapFileInput.value = '';
      setError('');
      resetResult();
    });
  }

  if (bootstrapFileInput) {
    bootstrapFileInput.addEventListener('change', function() {
      var file = bootstrapFileInput.files && bootstrapFileInput.files[0];
      if (!file) return;
      var version = ++bootstrapReadVersion;
      clearErrorFor('bootstrap');
      if (isPdfFile(file)) {
        if (bootstrapJsonInput) bootstrapJsonInput.value = '';
        renderTagsTable(null);
        setError(PDF_BOOTSTRAP_ERROR, 'bootstrap');
        return;
      }
      var reader = new FileReader();
      reader.onload = function() {
        if (version !== bootstrapReadVersion) return;
        if (bootstrapJsonInput) bootstrapJsonInput.value = String(reader.result || '');
        if (jsonInput.value.trim()) parseAndAnalyze();
        else {
          setError('');
          renderTagsTable(parseBootstrapInput());
        }
      };
      reader.onerror = function() {
        if (version !== bootstrapReadVersion) return;
        setError('Could not read the selected parts sidecar file.', 'bootstrap');
      };
      reader.readAsText(file);
    });
  }

  if (bootstrapJsonInput) {
    bootstrapJsonInput.addEventListener('blur', function() {
      clearErrorFor('bootstrap');
      renderTagsTable(parseBootstrapInput());
    });
  }

  if (copyButton) {
    copyButton.addEventListener('click', function() {
      var text = support ? support.textContent : '';
      if (!text) return;
      copyText(text, copyButton, 'Copy Summary');
    });
  }
})();
