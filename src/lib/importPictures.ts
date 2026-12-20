import { addSighting } from '../data/store'
import { shrink } from './image'
import { photoInfo } from './time'

const GUESSED = 'Time guessed from the file date: check it.'

// Pictures from the phone's gallery or another camera: time from the file name or EXIF, place from
// EXIF GPS (or later, on the map). Reports progress through `say`.
export async function importPictures(files: File[], say: (text: string) => void): Promise<void> {
  if (!files.length) return
  let n = 0
  for (const file of files) {
    say(`Importing ${++n} of ${files.length}…`)
    try {
      const info = await photoInfo(file)
      await addSighting(await shrink(file), info.takenAt, info.lat, info.lon, info.guessed ? GUESSED : undefined)
    } catch (e) {
      say(`Could not import ${file.name}: ${(e as Error).message}`)
      return
    }
  }
  say(`Imported ${files.length}. Photos without a location are under “Needs a location”.`)
}
