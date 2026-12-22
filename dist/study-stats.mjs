// Fixed panel design. Four comparisons from the same sitting contribute one
// sign to the analysis. Session IDs can detect reimports, not repeat visitors.
const panelFields = ['format', 'studyId', 'session', 'language', 'eligible', 'blind', 'trials']
const trialFields = ['prompt', 'type', 'a', 'b', 'vote']
const variants = ['personal', 'rhythm']
const choices = ['a', 'b', 'tie', 'neither']

function hasFields(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key))
}

function rejectReason(file, studyId) {
  if (!hasFields(file, panelFields) || file.format !== 'AccentMirror panel v1' ||
      typeof file.studyId !== 'string' || typeof file.session !== 'string' ||
      !/^[a-f0-9]{32}$/.test(file.session) || !['en', 'bg'].includes(file.language) ||
      typeof file.eligible !== 'boolean' || typeof file.blind !== 'boolean' ||
      !Array.isArray(file.trials) || file.trials.length !== 5) return 'malformed'
  if (file.studyId !== studyId) return 'otherStudy'
  if (!file.eligible) return 'ineligible'
  if (!file.blind) return 'unblinded'

  const prompts = new Set()
  let personalFirst = 0
  for (const trial of file.trials) {
    if (!hasFields(trial, trialFields) || ![1, 2, 3, 4].includes(trial.prompt) ||
        !variants.includes(trial.a) || !variants.includes(trial.b) ||
        !choices.includes(trial.vote)) return 'malformed'
    if (trial.type === 'pair' && trial.a !== trial.b) {
      if (prompts.has(trial.prompt)) return 'malformed'
      prompts.add(trial.prompt)
      if (trial.a === 'personal') personalFirst++
    } else if (trial.type !== 'control' || trial.a !== trial.b) return 'malformed'
  }
  return prompts.size === 4 && personalFirst === 2 ? null : 'malformed'
}

// Exact two-sided sign test against equal odds among decisive sessions.
// Assign unit weight to the binomial mode and recur toward zero. Symmetry
// accounts for the opposite tail without factorials or a tiny initial 2^-n.
function signTest(n, wins) {
  const cutoff = Math.min(wins, n - wins)
  const mode = Math.floor(n / 2)
  if (cutoff === mode) return 1
  let weight = 1, total = n % 2 ? 2 : 1, tail = 0
  for (let k = mode; k > 0 && weight > 0; k--) {
    weight *= k / (n - k + 1)
    total += 2 * weight
    if (k - 1 <= cutoff) tail += 2 * weight
  }
  return Math.min(1, tail / total)
}

// Two-sided 95% Wilson score interval for the conditional Personal share.
function wilson(n, wins) {
  const z = 1.959963984540054
  const center = wins + z * z / 2
  const radius = z * Math.sqrt(wins * (n - wins) / n + z * z / 4)
  const divisor = n + z * z
  return [wins === 0 ? 0 : (center - radius) / divisor,
    wins === n ? 1 : (center + radius) / divisor]
}

const emptyVotes = () => ({ personal: 0, rhythm: 0, tie: 0, neither: 0 })

function summarize(files) {
  let personal = 0, rhythm = 0, tied = 0
  const votes = emptyVotes()
  const prompts = [1, 2, 3, 4].map(prompt => ({ prompt, ...emptyVotes() }))
  for (const file of files) {
    let net = 0
    for (const trial of file.trials) {
      if (trial.type === 'control') continue
      const choice = ['a', 'b'].includes(trial.vote) ? trial[trial.vote] : trial.vote
      votes[choice]++
      prompts[trial.prompt - 1][choice]++
      if (choice === 'personal') net++
      if (choice === 'rhythm') net--
    }
    if (net > 0) personal++
    else if (net < 0) rhythm++
    else tied++
  }
  const decisive = personal + rhythm
  return {
    listeners: files.length, personal, rhythm, tied, decisive,
    share: decisive ? personal / decisive : null,
    interval: decisive ? wilson(decisive, personal) : null,
    pValue: decisive ? signTest(decisive, personal) : null,
    votes, prompts,
  }
}

export function analyze(reports, studyId) {
  if (!Array.isArray(reports) || typeof studyId !== 'string' || !studyId.trim())
    throw new TypeError('Provide an array of panel reports and the expected study ID.')
  const exclusions = {
    malformed: 0, otherStudy: 0, ineligible: 0, unblinded: 0, duplicates: 0, conflicts: 0,
  }
  const sessions = new Map()
  for (const file of reports) {
    const reason = rejectReason(file, studyId)
    if (reason) {
      exclusions[reason]++
      continue
    }
    // Property order is irrelevant, but the order of presentation is data.
    const key = JSON.stringify([file.language, file.trials.map(t => trialFields.map(k => t[k]))])
    const group = sessions.get(file.session)
    if (group) {
      group.size++
      if (key !== group.key) group.conflict = true
    } else sessions.set(file.session, { key, file, size: 1, conflict: false })
  }

  const valid = [], subset = []
  const controls = { a: 0, b: 0, tie: 0, neither: 0 }
  for (const { file, size, conflict } of sessions.values()) {
    if (conflict) {
      exclusions.conflicts += size
      continue
    }
    exclusions.duplicates += size - 1
    valid.push(file)
    const control = file.trials.find(t => t.type === 'control')
    controls[control.vote]++
    if (control.vote === 'tie') subset.push(file)
  }
  return {
    studyId, submitted: reports.length, accepted: valid.length, rejected: reports.length - valid.length,
    duplicates: exclusions.duplicates, conflicts: exclusions.conflicts, exclusions, controls,
    overall: summarize(valid), sensitivity: summarize(subset),
  }
}
