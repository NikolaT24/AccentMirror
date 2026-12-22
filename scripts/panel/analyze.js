let reports = []
let summary = analyze(reports, studyId)
let importing = false
function percentage(value) {
  return value.toLocaleString(language, { style: 'percent', maximumFractionDigits: 1 })
}
function showRows(target, rows) {
  $(target).replaceChildren(...rows.map(([label, value]) => {
    const row = document.createElement('div')
    row.className = 'row'
    const result = document.createElement('strong')
    result.textContent = value
    row.append(label, result)
    return row
  }))
}
function present(target, data) {
  const { personal, rhythm, tied, interval, share, pValue } = data
  const rows = [
    ['Personal', personal], ['Rhythm', rhythm], [t('No preference', 'Без предпочитание'), tied],
  ]
  if (interval) {
    rows.push([t('Personal share', 'Дял на Personal'), percentage(share)],
      [t('95% Wilson interval', '95% интервал на Уилсън'), interval.map(percentage).join(' – ')],
      [t('Exact two-sided sign test', 'Точен двустранен знаков тест'),
        pValue < 0.0001 ? 'p < 0.0001' : 'p = ' + pValue.toFixed(4)])
  } else rows.push([t('No decisive sessions', 'Няма изразени предпочитания'), '—'])
  showRows(target, rows)
}
function refresh() {
  const { submitted, accepted, rejected, overall, sensitivity, controls, exclusions } = summary
  $('files').disabled = importing
  $('export').disabled = $('clear').disabled = importing || !submitted
  $('count').textContent = accepted
  $('status').textContent = importing ? t('Reading files…', 'Зареждане…') :
    t('Files read · ', 'Прочетени файлове · ') + submitted + t('   /   Excluded · ', '   /   Изключени · ') + rejected
  $('empty').hidden = !!accepted
  $('findings').hidden = !accepted
  $('rejects').hidden = !rejected
  present('primary', overall)
  present('sensitivity', sensitivity)
  $('prompts').replaceChildren(...overall.prompts.map(row => {
    const tr = document.createElement('tr')
    for (const key of ['prompt', 'personal', 'rhythm', 'tie', 'neither']) {
      const td = document.createElement('td')
      td.textContent = row[key]
      tr.append(td)
    }
    return tr
  }))
  $('control').textContent = ['A · ' + controls.a, 'B · ' + controls.b,
    t('Alike · ', 'Без разлика · ') + controls.tie,
    t('Neither · ', 'Нито един · ') + controls.neither].join('   /   ')
  showRows('exclusions', [
    [t('Invalid or over 16 KiB', 'Невалидни или над 16 KiB'), exclusions.malformed],
    [t('Different study', 'Друго изследване'), exclusions.otherStudy],
    [t('Not eligible', 'Непокрити условия'), exclusions.ineligible],
    [t('Labels known', 'Известни обозначения'), exclusions.unblinded],
    [t('Duplicate copies', 'Повторени файлове'), exclusions.duplicates],
    [t('Conflicting versions', 'Противоречиви версии'), exclusions.conflicts],
  ])
}
$('files').onchange = async () => {
  const files = Array.from($('files').files)
  $('files').value = ''
  importing = true
  refresh()
  for (const file of files) {
    try {
      reports.push(file.size <= 16384 ? JSON.parse(await file.text()) : null)
    } catch { reports.push(null) }
  }
  summary = analyze(reports, studyId)
  importing = false
  refresh()
}
$('clear').onclick = () => {
  reports = []
  summary = analyze(reports, studyId)
  refresh()
}
$('export').onclick = () => saveJSON('AccentMirror-summary-' + studyId, summary)
translate()
