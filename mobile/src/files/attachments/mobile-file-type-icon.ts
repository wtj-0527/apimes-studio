import {
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileMusic,
  FilePlay,
  FileSpreadsheet,
  FileText,
  type AppIcon
} from '../../components/icons/app-icons'

const ICON_BY_EXTENSION: Record<string, AppIcon> = {}
function assign(icon: AppIcon, extensions: string): void {
  for (const extension of extensions.split(' ')) {
    ICON_BY_EXTENSION[extension] = icon
  }
}
// The groups desktop's file icons draw, so a file reads as the same kind on both.
assign(FileArchive, 'zip gz tgz tar bz2 xz 7z rar apk dmg')
assign(FileSpreadsheet, 'csv tsv xls xlsx numbers')
assign(FileImage, 'png jpg jpeg gif webp heic svg bmp ico')
assign(FilePlay, 'mp4 mov webm mkv avi m4v')
assign(FileMusic, 'mp3 wav m4a aac flac ogg opus')
assign(
  FileCode,
  'js jsx ts tsx json py rb go rs java kt swift c cc cpp h sh yml yaml toml html css xml'
)
assign(FileText, 'txt md pdf doc docx rtf pages key ppt pptx log')

/** The lucide icon for a file name's type; a plain file when the extension says nothing. */
export function mobileFileTypeIcon(name: string): AppIcon {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase()
  return (
    (extension && Object.hasOwn(ICON_BY_EXTENSION, extension) && ICON_BY_EXTENSION[extension]) ||
    File
  )
}
