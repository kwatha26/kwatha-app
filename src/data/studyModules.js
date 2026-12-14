import { disciplines } from './disciplines.js'

export const programmeTypes = [
  { id: 'normal', label: 'Normal programme' },
  { id: 'extended', label: 'Extended programme' },
]

export const programmes = disciplines.map((discipline) => ({
  discipline,
  normalCode: null,
  extendedCode: null,
  duration: null,
  variants: programmeTypes.map(({ id, label }) => ({
    id: `${discipline}:${id}`,
    type: label,
    programmeType: id,
    qualificationCode: null,
    duration: null,
  })),
}))

/**
 * Curriculum module records use null for fields that have not been verified.
 * Empty prerequisite/co-requisite arrays should only mean the prospectus
 * explicitly lists none; an unavailable field remains null.
 *
 * @typedef {Object} StudyModule
 * @property {string} discipline
 * @property {string} programmeType
 * @property {string} moduleName
 * @property {string|null} moduleCode
 * @property {number|null} nqfLevel
 * @property {number|null} nqfCredits
 * @property {number|null} academicYear
 * @property {number|null} semester
 * @property {string[]|null} prerequisites
 * @property {string[]|null} coRequisites
 * @property {string[]} classifications
 * @property {string|null} description
 * @property {string[]|null} learningOutcomes
 * @property {string|null} prospectusReference
 */

export const studyModules = []

export const catalogueNotes = {
  source: '2026 UNAM School of Engineering and the Built Environment Prospectus',
  status: 'awaiting-prospectus',
  message: 'The prospectus has not been provided in this workspace. No curriculum records have been imported or verified.',
  unavailableValue: 'Not specified in prospectus',
}

export function getModulesForDiscipline(discipline) {
  if (!discipline) return []
  return studyModules.filter((module) => module.discipline === discipline)
}

export function searchModules(query, filters = {}) {
  const needle = query.trim().toLowerCase()
  return studyModules.filter((module) => {
    const matchesText = !needle || [
      module.moduleName,
      module.moduleCode,
      module.discipline,
      module.description,
      ...(module.learningOutcomes ?? []),
    ].some((value) => value?.toLowerCase().includes(needle))

    return matchesText
      && (!filters.discipline || module.discipline === filters.discipline)
      && (!filters.academicYear || module.academicYear === Number(filters.academicYear))
      && (!filters.semester || module.semester === Number(filters.semester))
      && (!filters.programmeType || module.programmeType === filters.programmeType)
  })
}
