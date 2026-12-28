import list from './words.json' with { type: 'json' }

/** WHAT PEOPLE CALL A TOOL, for the search: a command's own name and description often hold none of the words somebody would use. */
export type Words = { /** What it is called. */ names: string; /** What is said about it. */ about: string }

const LIST = list as unknown as Readonly<Record<string, readonly [names: string, about: string]>>
export const wordsFor = (command: string): Words => ({ names: LIST[command]?.[0] ?? '', about: LIST[command]?.[1] ?? '' })
/** For the test: a tool that is renamed leaves its words behind. */
export const WORDS_FOR: ReadonlyArray<string> = Object.keys(LIST)

/** Said when asking for anything at all. */
export const FILLER =
  'the and for with of to an in on it is are be was this that these those my your his her him its their them from into onto at by as so can do how what where when which who some any but not up off out over tool make made making need want let give put get use using like thing something whole last one two very just model user'

/**
 * ONE THING, SEVERAL WORDS. A tool found by another word of the same line counts for a bit less than one found by
 * the word itself. Only words that mean the same for every tool: what is true of one tool alone is in the list above.
 */
export const SAME: ReadonlyArray<string> = [
  'part object piece item component',
  'color colour tint paint dye',
  'background backdrop',
  'mask select selection pick',
  'invert flip reverse opposite',
  'duplicate copy clone',
  'floor ground',
  'size tall height high wide width long length dimension big',
  'smooth soften polish relax',
  'join merge combine fuse weld union glue attach connect',
  'hole gap opening',
  'cavity crevice groove crack recess',
  'crease fold wrinkle pleat',
  'cloth fabric textile',
  'garment clothes clothing outfit costume',
  'skeleton bone joint rig armature',
  'light lamp lighting',
  'picture image photo drawing sketch',
  'delete remove erase',
  'point vertex vertices',
  'polygon triangle polycount',
  'reduce simplify fewer lighter',
  'dense density resolution subdivide',
  'taper narrow pointed pointy',
  'rotate turn spin',
  'move place position shift',
  'scale resize enlarge shrink stretch',
  'cut slice trim chop saw',
  'folder group organise organize',
  'symmetry symmetrical mirror',
  'gradient fade transition',
  'border rim',
  'blur feather',
  'body human person character figure mannequin',
  'repair fix broken error',
  'path curve line',
  'arrange pack layout',
  'visible visibility hide show',
  'solo isolate only',
  'all everything entire everywhere',
  'texture pattern',
  'rope cable cord wire string',
  'thick thickness thin',
]
