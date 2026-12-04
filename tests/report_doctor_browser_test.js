// Standards-browser regression for Report Doctor file pickers, the parts
// list shown from a parts file alone (T18), adjacent feedback privacy
// guidance and the phone menu. This launches an
// already-installed Chromium browser; it does not emulate DOM, File,
// DataTransfer, or FileReader APIs. Browser lookup (Chrome first on Windows),
// page loading and temp-folder cleanup are shared with the other
// real-browser tests through tests/browser_harness.js.
'use strict';

var fs = require('fs');
var path = require('path');
var harness = require('./browser_harness');

var ROOT = harness.ROOT;
var localizeAssets = harness.localizeAssets;
var injectTest = harness.injectTest;
var runBrowserPage = harness.runBrowserPage;

var REPORT_TEST = String.raw`
(function() {
  var result = document.createElement('pre');
  result.id = 'browser-test-result';
  result.dataset.status = 'running';
  document.body.appendChild(result);

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function selectFile(input, fileName, contents) {
    var transfer = new DataTransfer();
    transfer.items.add(new File([contents], fileName, { type: 'application/json' }));
    input.files = transfer.files;
    check(input.files.length === 1, '#' + input.id + ' must expose one selected file');
    check(input.files[0] instanceof File, '#' + input.id + ' must expose a real File');
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // The harness runs Chrome with --virtual-time-budget. Whenever this page
  // is idle, Chrome moves its clock straight to the next timer, and a
  // FileReader read in progress does not hold it back. A setTimeout poll
  // therefore spent its whole 1 s limit in a few real milliseconds and failed
  // whenever the read was slightly slow (CI 2026-10-28, 2026-11-24 and
  // 2026-11-25). Wait between MessageChannel tasks instead: the page is never
  // idle, so its clock barely moves until the read completes, and the
  // 1 s limit (on that clock) still fails a read that never fills the field.
  var waitChannel = new MessageChannel();
  function nextTask() {
    return new Promise(function(resolve) {
      waitChannel.port1.onmessage = function() { resolve(); };
      waitChannel.port2.postMessage(null);
    });
  }

  async function waitForValue(input, expected) {
    var start = performance.now();
    while (input.value !== expected) {
      if (performance.now() - start >= 1000) {
        throw new Error('#' + input.id + ' was not populated by FileReader');
      }
      await nextTask();
    }
  }

  Promise.resolve().then(async function() {
    var reportFile = document.getElementById('report-file');
    var bootstrapFile = document.getElementById('bootstrap-file');
    var reportJson = document.getElementById('report-json');
    var bootstrapJson = document.getElementById('bootstrap-json');
    var pickers = [reportFile, bootstrapFile];

    pickers.forEach(function(input) {
      check(input instanceof HTMLInputElement, '#' + input.id + ' must be a real HTMLInputElement');
      check(input.type === 'file', '#' + input.id + ' must remain a file input');
      check(input.labels.length === 1, '#' + input.id + ' must have exactly one associated label');
      check(input.labels[0].control === input, '#' + input.id + ' label must control that exact picker');
      check(document.querySelectorAll('[id="' + input.id + '"]').length === 1, '#' + input.id + ' must be unique');
    });

    var reportContents = 'deliberately invalid report JSON';
    reportJson.value = 'report sentinel';
    bootstrapJson.value = 'bootstrap sentinel';
    selectFile(reportFile, 'import_report.json', reportContents);
    await waitForValue(reportJson, reportContents);
    check(bootstrapJson.value === 'bootstrap sentinel', 'report picker must not update bootstrap JSON');

    var bootstrapContents = '{"schema":"bcs.parts_bootstrap/1.0","rows":[]}';
    reportJson.value = 'report sentinel';
    bootstrapJson.value = 'bootstrap sentinel';
    selectFile(bootstrapFile, 'parts_bootstrap.json', bootstrapContents);
    await waitForValue(bootstrapJson, bootstrapContents);
    check(reportJson.value === 'report sentinel', 'bootstrap picker must not update report JSON');

    // T18: a real importer parts file with no report shows the parts list
    // on screen (it used to sit inside the hidden diagnosis area).
    var tagsSection = document.getElementById('doctor-tags-section');
    var output = document.getElementById('doctor-output');
    function shown(el) { return el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none'; }
    document.getElementById('clear-report').click();
    check(!shown(tagsSection) && !shown(output), 'Clear must hide the parts list and the diagnosis');
    selectFile(bootstrapFile, 'parts_bootstrap.json', IMPORTER_PARTS);
    await waitForValue(bootstrapJson, IMPORTER_PARTS);
    check(document.getElementById('doctor-error').textContent === '', 'a parts file alone is not an error: ' +
      document.getElementById('doctor-error').textContent);
    check(shown(tagsSection), 'a parts file alone must show the parts list on screen');
    check(!shown(output), 'a parts file alone must not show a diagnosis');
    var marks = Array.from(tagsSection.querySelectorAll('tbody tr')).map(function(tr) {
      return tr.cells[0].textContent;
    });
    check(marks.join(',') === 'EX101,EX102,EX103', 'parts list must show the importer rows; got ' + marks.join(','));
    check(tagsSection.querySelectorAll('.copy-tag').length === 0, 'importer rows carry no part_id, so no tag links');
    check(/No row carries a part_id/.test(document.getElementById('doctor-tags-summary').textContent),
      'the summary must say why there are no tag links');
    document.getElementById('analyze-report').click();
    check(document.getElementById('doctor-error').textContent === '', 'Analyze with only a parts file is not an error');
    check(shown(tagsSection) && tagsSection.querySelectorAll('tbody tr').length === 3,
      'Analyze with only a parts file must keep the parts list on screen');

    // W3: dropping a PDF drawing or non-JSON file shows plain shop-English guidance
    // without raw Unexpected token text, and blurring empty #bootstrap-json preserves it.
    document.getElementById('clear-report').click();
    var pdfTransfer = new DataTransfer();
    pdfTransfer.items.add(new File(['%PDF-1.7\n1 0 obj\n<<>>\nendobj'], 'fictional_drawing.pdf', { type: 'application/pdf' }));
    reportFile.files = pdfTransfer.files;
    reportFile.dispatchEvent(new Event('change', { bubbles: true }));
    var pdfErr = document.getElementById('doctor-error').textContent;
    check(/PDF drawing/.test(pdfErr) && /_import_report\.json/.test(pdfErr),
      'dropping a .pdf file must show plain-English PDF error; got: ' + pdfErr);
    check(!/Unexpected token/i.test(pdfErr), 'PDF error must not leak raw JSON.parse syntax message');
    bootstrapJson.value = '';
    bootstrapJson.dispatchEvent(new Event('blur'));
    check(document.getElementById('doctor-error').textContent === pdfErr,
      'blurring an empty #bootstrap-json must not wipe the active report error');

    // W6: loading a LibreCAD resumable import report works end-to-end in the browser.
    var resumableJson = JSON.stringify({
      schema: 'bcs.resumable_import_report/1.0',
      result: 'complete',
      pages_requested: [1, 2],
      pages_certified: [1],
      pages_degraded: [2],
      text_items_degraded: [{ page: 2, delivered: 'raster', reason: 'unverified font', reason_code: 'item_degraded_after_unproven_failure' }],
      text_items_degraded_total: 1,
      text_items_degraded_truncated: false,
      page_reports: ['C:\\fictional_jobs\\D042_resume\\page_0001_import_report.json', 'C:\\fictional_jobs\\D042_resume\\page_0002_import_report.json'],
      warnings: 2,
      searchable_text_companions: { enabled: true, written: 12, not_representable: 0, failed: 0, mismatch: 0, layers: ['P001_TEXT_SEARCH'] },
      resolved_scale: { factor: 48, notation: '1/4" = 1\'-0"', source: 'titleblock', confidence: 0.95, fallback_reason: null },
      pictures_omitted_r12: {
        pictures: 1,
        pages: [{ source_page_number: 2, pictures: 1, layer: 'P002_PICTURES_OMITTED_R12' }]
      }
    });
    selectFile(reportFile, 'D042_import_report.json', resumableJson);
    await waitForValue(reportJson, resumableJson);
    check(document.getElementById('doctor-error').textContent === '',
      'resumable import report must be accepted without error: ' + document.getElementById('doctor-error').textContent);
    check(shown(output), 'resumable import report must show the diagnosis panel');
    check(document.getElementById('doctor-status').textContent === 'Review',
      'degraded resumable report must show Review status; got: ' + document.getElementById('doctor-status').textContent);
    check(document.getElementById('doctor-metrics').textContent.indexOf('LibreCAD') !== -1,
      'resumable import report must identify host LibreCAD');
    check(document.getElementById('doctor-findings').textContent.indexOf('on page(s) 2;') !== -1,
      'resumable report must list writer-shaped source_page_number R12 pages; got: ' + document.getElementById('doctor-findings').textContent);
    check(document.getElementById('doctor-actions').textContent.indexOf('_resume') !== -1,
      'resumable import report must point to _resume page reports');

    result.dataset.status = 'pass';
    result.textContent = 'PASS real label, File, input.files, change, FileReader behavior, PDF/blur handling, resumable report and parts list';
  }).catch(function(error) {
    result.dataset.status = 'fail';
    result.textContent = error.stack || error.message || String(error);
  });
})();
`;

var FEEDBACK_TEST = String.raw`
(function() {
  var result = document.createElement('pre');
  result.id = 'browser-test-result';
  result.dataset.status = 'running';
  document.body.appendChild(result);

  try {
    var instruction = 'Do not send confidential or sensitive PDFs.';
    var sampleRequest = Array.from(document.querySelectorAll('p')).find(function(node) {
      return node.textContent.includes('PDF samples');
    });
    if (!sampleRequest) throw new Error('PDF sample request is missing');

    var adjacentWarning = sampleRequest.nextElementSibling;
    if (!adjacentWarning || adjacentWarning.textContent.trim() !== 'Privacy: ' + instruction) {
      throw new Error('PDF sample request must be followed by the unqualified confidential-or-sensitive warning');
    }

    var checklistItem = Array.from(document.querySelectorAll('li')).find(function(node) {
      return node.textContent.includes('For importer bugs:');
    });
    if (!checklistItem || !checklistItem.textContent.trim().endsWith(instruction)) {
      throw new Error('Importer checklist must repeat the unqualified confidential-or-sensitive warning');
    }

    result.dataset.status = 'pass';
    result.textContent = 'PASS rendered privacy guidance';
  } catch (error) {
    result.dataset.status = 'fail';
    result.textContent = error.stack || error.message || String(error);
  }
})();
`;

var browser = harness.findBrowser();
// Written by the importers' own parts_bootstrap writer (fictional job D042).
var IMPORTER_PARTS = fs.readFileSync(
  path.join(__dirname, 'fixtures', 'report_doctor', 'parts_bootstrap_importer.json'), 'utf8');
var NAV_TEST = String.raw`
(function() {
  var result = document.createElement('pre');
  result.id = 'browser-test-result';
  document.body.appendChild(result);
  document.addEventListener('DOMContentLoaded', function() {
    try {
      var button = document.getElementById('nav-toggle');
      var menu = document.getElementById('nav-menu');
      function check(condition, message) { if (!condition) throw new Error(message); }
      button.click();
      check(button.getAttribute('aria-expanded') === 'true', 'menu must open');
      check(!menu.classList.contains('hidden'), 'open menu must be visible');
      menu.querySelector('a[href="#toolkit"]').click();
      check(button.getAttribute('aria-expanded') === 'false', 'selecting a link must close the mobile menu');
      check(menu.classList.contains('hidden'), 'selected menu must be hidden');
      button.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check(menu.classList.contains('hidden'), 'Escape must close the menu');
      check(document.activeElement === button, 'Escape must return focus to the menu button');
      button.click();
      document.body.click();
      check(menu.classList.contains('hidden'), 'clicking outside must close the menu');
      result.dataset.status = 'pass';
      result.textContent = 'PASS mobile menu open, link selection, Escape and outside click';
    } catch (error) {
      result.dataset.status = 'fail';
      result.textContent = error.stack || error.message;
    }
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ bcsTest: true, status: result.dataset.status, text: result.textContent }, '*');
    }
  });
})();
`;
var tempRoot = harness.makeTempRoot('bcs-website-browser-test-');

try {
  var reportHtml = localizeAssets(
    fs.readFileSync(path.join(ROOT, 'report-doctor.html'), 'utf8')
  );
  runBrowserPage(browser, tempRoot, 'report-doctor', injectTest(reportHtml,
    'var IMPORTER_PARTS = ' + JSON.stringify(IMPORTER_PARTS).replace(/</g, '\\u003c') + ';\n' + REPORT_TEST));

  var feedbackHtml = localizeAssets(
    fs.readFileSync(path.join(ROOT, 'feedback.html'), 'utf8')
  );
  runBrowserPage(browser, tempRoot, 'feedback', injectTest(feedbackHtml, FEEDBACK_TEST));
  var indexHtml = localizeAssets(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
  // The menu button is a phone control (md:hidden): from 768 px up it is
  // hidden, so Escape cannot move focus back to it. Run the phone-menu checks
  // in a 390 x 844 viewport (the size main chose). The shared harness sets the
  // viewport with a frame, so it is exact on Windows too, where headless
  // browsers will not shrink their window below about 500 px.
  runBrowserPage(browser, tempRoot, 'navigation', injectTest(indexHtml, NAV_TEST), { width: 390, height: 844 });
} finally {
  harness.removeTempRoot(tempRoot);
}

console.log('PASS report_doctor_browser_test: native browser DOM, file-input behavior and mobile navigation');
