/**
 * Equipment illustration profiles.
 *
 * A profile is artwork plus the vocabulary that verifies it fits a project. It holds no business values: part
 * bindings name generic specification keys produced by the backend extractor, and every value, count, version and
 * excerpt drawn on the illustration is read from the project's records at run time.
 *
 * A profile is offered only when (a) every vocabulary group is found in the project's own documents and (b) at least
 * `minBoundParts` of its parts bind to change records. Users can also pick a profile or turn illustrations off per
 * project; an explicit pick is still validated against the records before anything is drawn.
 */

export type PartKind = 'count' | 'perimeter' | 'module' | 'spec'

export interface PartDef {
  /** Stable id used by the artwork. */
  id: string
  /** Generic part name shown on the drawing and in the part list. */
  name: string
  /** Backend specification keys that this part illustrates, in priority order. */
  specKeys: string[]
  kind: PartKind
  /**
   * Terms used to pick supporting sentences from the bound design section (verbatim). They describe the equipment
   * class, not a particular project; sentences are only shown if the stored document really contains them.
   */
  evidenceTerms: string[]
  /** Terms that, when present in the bound design section, show the neighbouring equipment zone on the drawing. */
  neighbourTerms?: string[]
  /** Terms that, when present in the bound design section, draw the arm-travel extension over new positions. */
  travelTerms?: string[]
}

export interface EquipmentProfile {
  id: string
  name: string
  /** Each inner list is a group of synonyms; every group must occur in the project's documents. */
  vocabulary: string[][]
  minBoundParts: number
  parts: PartDef[]
}

export const PROFILES: EquipmentProfile[] = [
  {
    id: 'drone-dock',
    name: '无人机换电机巢',
    vocabulary: [['机巢', '换电巢', '机库'], ['无人机', '飞行器']],
    minBoundParts: 2,
    parts: [
      { id: 'bay', name: '电池仓', specKeys: ['battery_slots'], kind: 'count', evidenceTerms: ['行程', '槽位', '托架', '净空'], neighbourTerms: ['机柜', '配电箱', '电控柜', '通信柜'], travelTerms: ['行程'] },
      { id: 'seal', name: '舱门密封', specKeys: ['protection_level'], kind: 'perimeter', evidenceTerms: ['密封', '防护', '过线'] },
      { id: 'heater', name: '电池仓加热', specKeys: ['battery_heating'], kind: 'module', evidenceTerms: ['加热', '低温', '温控'] },
      { id: 'climate', name: '整机工作温度', specKeys: ['operating_temperature'], kind: 'spec', evidenceTerms: ['温度', '低温', '散热'] },
      { id: 'power', name: '配电进线', specKeys: ['power_supply'], kind: 'spec', evidenceTerms: ['断路器', '空开', '功率', '电流'] },
      { id: 'envelope', name: '外廓尺寸', specKeys: ['overall_dimensions'], kind: 'spec', evidenceTerms: ['外廓', '尺寸', '占地'] },
    ],
  },
]

export const ART_CHOICE_KEY = (projectId: number) => `liangyi.art.${projectId}`
export type ArtChoice = 'auto' | 'none' | string
