import { useEffect, useMemo, useState } from 'react'
import {
  CopyCheck,
  Copy,
  Eraser,
  FileImage,
  LoaderCircle,
  Settings2,
  ScanText,
  Sparkles,
  SplitSquareVertical,
  Upload,
} from 'lucide-react'

const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']

const DEFAULT_WHITELIST =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789&.,:;'\"!/?()+£$€-%@#*[]{}|_<> "

const DEFAULT_SETTINGS = {
  upscale: 2.2,
  contrastBoost: 58,
  threshold: 168,
  invert: false,
  preserveSpaces: true,
  psmModes: '4,6,11',
  whitelist: DEFAULT_WHITELIST,
  minColumnGap: 24,
  minRegionWidth: 180,
  useTemplateRegions: true,
  menuProfile: 'three-column-poster',
}

function parsePsmModes(psmModesText) {
  const parsedModes = psmModesText
    .split(',')
    .map((item) => Number.parseInt(item.trim(), 10))
    .filter((value) => Number.isInteger(value) && value >= 0 && value <= 13)

  if (parsedModes.length === 0) {
    return [4, 6, 11]
  }

  return [...new Set(parsedModes)]
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  return canvas
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const fileUrl = URL.createObjectURL(file)
    const imageElement = new Image()

    imageElement.onload = () => {
      URL.revokeObjectURL(fileUrl)
      resolve(imageElement)
    }

    imageElement.onerror = () => {
      URL.revokeObjectURL(fileUrl)
      reject(new Error('Unable to load image for preprocessing.'))
    }

    imageElement.src = fileUrl
  })
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function preprocessImageToCanvas(imageElement, settings) {
  const resizedWidth = Math.min(4200, imageElement.width * settings.upscale)
  const resizedHeight = Math.min(5200, imageElement.height * settings.upscale)
  const preprocessCanvas = createCanvas(resizedWidth, resizedHeight)
  const context = preprocessCanvas.getContext('2d', { willReadFrequently: true })

  if (!context) {
    throw new Error('Canvas is not available in this browser.')
  }

  context.drawImage(imageElement, 0, 0, preprocessCanvas.width, preprocessCanvas.height)

  const imageData = context.getImageData(0, 0, preprocessCanvas.width, preprocessCanvas.height)
  const { data } = imageData
  const contrastFactor = 1 + settings.contrastBoost / 100

  for (let index = 0; index < data.length; index += 4) {
    const red = data[index]
    const green = data[index + 1]
    const blue = data[index + 2]

    let grayscale = 0.299 * red + 0.587 * green + 0.114 * blue
    grayscale = (grayscale - 128) * contrastFactor + 128
    grayscale = clamp(grayscale, 0, 255)

    const thresholded = grayscale >= settings.threshold ? 255 : 0
    const pixelValue = settings.invert ? 255 - thresholded : thresholded

    data[index] = pixelValue
    data[index + 1] = pixelValue
    data[index + 2] = pixelValue
    data[index + 3] = 255
  }

  context.putImageData(imageData, 0, 0)
  return preprocessCanvas
}

function detectColumnRegions(processedCanvas, settings) {
  const context = processedCanvas.getContext('2d', { willReadFrequently: true })

  if (!context) {
    return [{ x: 0, y: 0, width: processedCanvas.width, height: processedCanvas.height, label: 'Full Menu' }]
  }

  const { width, height } = processedCanvas
  const imageData = context.getImageData(0, 0, width, height)
  const histogram = new Array(width).fill(0)

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      const pixel = imageData.data[index]

      if (pixel < 120) {
        histogram[x] += 1
      }
    }
  }

  const smoothed = histogram.map((_, x) => {
    const left = Math.max(0, x - 3)
    const right = Math.min(width - 1, x + 3)
    let sum = 0

    for (let i = left; i <= right; i += 1) {
      sum += histogram[i]
    }

    return sum / (right - left + 1)
  })

  const emptyColumnThreshold = Math.max(6, height * 0.015)
  const separators = []
  let gapStart = -1

  for (let x = 0; x < width; x += 1) {
    const isGap = smoothed[x] <= emptyColumnThreshold

    if (isGap && gapStart === -1) {
      gapStart = x
    }

    if (!isGap && gapStart !== -1) {
      const gapWidth = x - gapStart

      if (gapWidth >= settings.minColumnGap) {
        separators.push(Math.round((gapStart + x) / 2))
      }

      gapStart = -1
    }
  }

  const edges = [0, ...separators, width]
  const regions = []

  for (let i = 0; i < edges.length - 1; i += 1) {
    const regionX = edges[i]
    const regionWidth = edges[i + 1] - edges[i]

    if (regionWidth >= settings.minRegionWidth) {
      regions.push({
        x: regionX,
        y: 0,
        width: regionWidth,
        height,
        label: `Column ${regions.length + 1}`,
      })
    }
  }

  if (regions.length === 0) {
    return [{ x: 0, y: 0, width, height, label: 'Full Menu' }]
  }

  return regions.sort((first, second) => first.x - second.x)
}

function getTemplateRegions(canvasWidth, canvasHeight, profile) {
  if (profile !== 'three-column-poster') {
    return [{ x: 0, y: 0, width: canvasWidth, height: canvasHeight, label: 'Full Menu' }]
  }

  const px = (ratio) => Math.round(canvasWidth * ratio)
  const py = (ratio) => Math.round(canvasHeight * ratio)

  return [
    { label: 'SMASH BURGERS', x: px(0.0), y: py(0.0), width: px(0.33), height: py(0.35) },
    { label: 'CLASSIC BURGERS', x: px(0.0), y: py(0.35), width: px(0.33), height: py(0.19) },
    { label: 'CHICKEN FILLET BURGERS', x: px(0.0), y: py(0.54), width: px(0.33), height: py(0.18) },
    { label: 'CRISPY HOT WINGS / CHOOSE YOUR FLAVOUR', x: px(0.0), y: py(0.72), width: px(0.33), height: py(0.10) },
    { label: 'CHICKEN TENDERS / NUGGETS & BITES', x: px(0.0), y: py(0.82), width: px(0.33), height: py(0.18) },

    { label: 'KEBABS', x: px(0.33), y: py(0.0), width: px(0.35), height: py(0.24) },
    { label: 'FLAVOURED KEBABS', x: px(0.33), y: py(0.24), width: px(0.35), height: py(0.46) },
    { label: 'LOADED FRIES & MAC N CHEESE', x: px(0.33), y: py(0.70), width: px(0.35), height: py(0.30) },

    { label: 'PIZZAS', x: px(0.68), y: py(0.0), width: px(0.32), height: py(0.32) },
    { label: 'PIZZA DEAL', x: px(0.68), y: py(0.32), width: px(0.32), height: py(0.17) },
    { label: 'GARLIC BREAD / WRAPS / NACHOS', x: px(0.68), y: py(0.49), width: px(0.32), height: py(0.22) },
    { label: 'PARMESAN / SIDES', x: px(0.68), y: py(0.71), width: px(0.32), height: py(0.29) },
  ]
}

function extractRegionCanvas(sourceCanvas, region) {
  const regionCanvas = createCanvas(region.width, region.height)
  const context = regionCanvas.getContext('2d')

  if (!context) {
    return regionCanvas
  }

  context.drawImage(
    sourceCanvas,
    region.x,
    region.y,
    region.width,
    region.height,
    0,
    0,
    region.width,
    region.height,
  )

  return regionCanvas
}

function scoreOcrText(text) {
  const normalizedText = text ?? ''
  const lettersAndDigits = (normalizedText.match(/[A-Za-z0-9]/g) ?? []).length
  const menuSymbols = (normalizedText.match(/[£$€.%&@:/'’()-]/g) ?? []).length
  const invalidSymbols = (normalizedText.match(/[~^`]/g) ?? []).length
  const lines = normalizedText.split('\n').filter((line) => line.trim().length > 0).length

  return lettersAndDigits * 1.25 + menuSymbols * 0.8 + lines * 0.45 - invalidSymbols * 2
}

function cleanLooseText(text) {
  return (text ?? '')
    .replace(/[|]{2,}/g, '|')
    .replace(/\s{3,}/g, '  ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function normalizeTextForParsing(text) {
  return cleanLooseText(text)
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/\b[€$]\s?(\d)/g, '£$1')
    .replace(/\bE(\d)/g, '£$1')
    .replace(/\bL(\d)/g, '£$1')
    .replace(/\s+£/g, ' £')
}

function normalizePrice(rawPrice) {
  if (!rawPrice) return ''

  let value = rawPrice
    .replace(/[€$]/g, '£')
    .replace(/[^0-9.£]/g, '')
    .replace(/^([0-9])/, '£$1')

  if (!value.includes('£')) {
    value = `£${value}`
  }

  const digits = value.replace(/[^0-9.]/g, '')

  if (/^£\d{3}$/.test(value)) {
    return `£${digits.slice(0, 1)}.${digits.slice(1)}`
  }

  if (/^£\d{4}$/.test(value)) {
    return `£${digits.slice(0, 2)}.${digits.slice(2)}`
  }

  if (/^£\d+\.\d{2}$/.test(value)) {
    return value
  }

  if (/^£\d+\.\d$/.test(value)) {
    return `${value}0`
  }

  return value
}

function isLikelyPriceToken(token) {
  return /^(?:£|E|L|€|\$)?\d{1,3}(?:\.\d{1,2})?$/.test((token ?? '').trim())
}

function looksLikeHeader(line) {
  const trimmed = line.trim()
  if (!trimmed) return false
  if (trimmed.length > 55) return false
  if (trimmed.includes('£')) return false

  const letterChars = (trimmed.match(/[A-Za-z]/g) ?? []).length
  const uppercaseChars = (trimmed.match(/[A-Z]/g) ?? []).length
  const uppercaseRatio = letterChars === 0 ? 0 : uppercaseChars / letterChars

  return uppercaseRatio > 0.72 && /^[A-Z0-9 &'’/:-]+$/.test(trimmed)
}

function looksLikeDescription(line) {
  const trimmed = line.trim()
  if (!trimmed) return false
  if (trimmed.includes('£')) return false

  return /,|with|served|choice|cheese|salad|sauce|pepper|onion|fries|beef|chicken|lamb|donner|naan|burger|pizza|wrap/i.test(
    trimmed,
  )
}

function parseStructuredSection(rawText, fallbackLabel) {
  const normalized = normalizeTextForParsing(rawText)
  const rawLines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const structured = {
    category: fallbackLabel,
    items: [],
    notes: [],
  }

  let activeItem = null

  for (let index = 0; index < rawLines.length; index += 1) {
    const line = rawLines[index]

    if (looksLikeHeader(line)) {
      if (structured.items.length === 0 && line.length >= 4) {
        structured.category = line
        continue
      }
    }

    const tokens = line.split(/\s+/)
    const lastToken = tokens[tokens.length - 1]
    const hasTrailingPrice = isLikelyPriceToken(lastToken)

    if (hasTrailingPrice) {
      const price = normalizePrice(lastToken)
      const itemName = line.slice(0, line.lastIndexOf(lastToken)).trim().replace(/[.:,-]+$/, '')

      if (itemName.length >= 2) {
        activeItem = {
          name: itemName,
          price,
          description: '',
        }
        structured.items.push(activeItem)
        continue
      }
    }

    const inlinePriceMatch = line.match(/(.+?)\s+(£\d{1,2}(?:\.\d{1,2})?|[EL€$]\d{1,2}(?:\.\d{1,2})?)$/)
    if (inlinePriceMatch) {
      activeItem = {
        name: inlinePriceMatch[1].trim().replace(/[.:,-]+$/, ''),
        price: normalizePrice(inlinePriceMatch[2]),
        description: '',
      }
      structured.items.push(activeItem)
      continue
    }

    if (looksLikeDescription(line) && activeItem) {
      activeItem.description = activeItem.description
        ? `${activeItem.description} ${line}`
        : line
      continue
    }

    if (activeItem && line.length < 85 && !looksLikeHeader(line)) {
      activeItem.description = activeItem.description
        ? `${activeItem.description} ${line}`
        : line
      continue
    }

    structured.notes.push(line)
  }

  return structured
}

function formatStructuredSections(sections) {
  return sections
    .map((section) => {
      const header = `[${section.category}]`

      const itemsText = section.items
        .map((item) => {
          const priceText = item.price ? ` - ${item.price}` : ''
          const descriptionText = item.description ? `\n  ${item.description}` : ''
          return `• ${item.name}${priceText}${descriptionText}`
        })
        .join('\n')

      const notesText =
        section.notes.length > 0
          ? `\nNotes:\n${section.notes.map((note) => `- ${note}`).join('\n')}`
          : ''

      return `${header}\n${itemsText || 'No clean items parsed.'}${notesText}`.trim()
    })
    .join('\n\n')
    .trim()
}

async function runRegionOcrWithModes(regionCanvas, psmModes, settings, tesseract, onProgress) {
  let bestText = ''
  let bestScore = Number.NEGATIVE_INFINITY

  for (let modeIndex = 0; modeIndex < psmModes.length; modeIndex += 1) {
    const psmMode = psmModes[modeIndex]

    const { data } = await tesseract.recognize(regionCanvas, 'eng', {
      tessedit_pageseg_mode: psmMode,
      preserve_interword_spaces: settings.preserveSpaces ? 1 : 0,
      tessedit_char_whitelist: settings.whitelist,
      logger: ({ progress }) => {
        if (typeof progress === 'number') {
          onProgress(modeIndex, progress)
        }
      },
    })

    const candidateText = cleanLooseText(data.text ?? '')
    const candidateScore = scoreOcrText(candidateText)

    if (candidateScore > bestScore) {
      bestScore = candidateScore
      bestText = candidateText
    }
  }

  return bestText
}

export function OCRImageToText() {
  const [selectedFile, setSelectedFile] = useState(null)
  const [originalPreviewUrl, setOriginalPreviewUrl] = useState('')
  const [processedPreviewUrl, setProcessedPreviewUrl] = useState('')
  const [extractedText, setExtractedText] = useState('')
  const [regionCount, setRegionCount] = useState(0)
  const [copied, setCopied] = useState(false)
  const [progressPercent, setProgressPercent] = useState(0)
  const [isExtracting, setIsExtracting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [statusMessage, setStatusMessage] = useState('Ready for menu extraction')
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)

  useEffect(() => {
    if (!selectedFile) {
      setOriginalPreviewUrl('')
      return
    }

    const nextPreviewUrl = URL.createObjectURL(selectedFile)
    setOriginalPreviewUrl(nextPreviewUrl)

    return () => URL.revokeObjectURL(nextPreviewUrl)
  }, [selectedFile])

  useEffect(() => {
    if (!copied) return undefined
    const timeoutId = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timeoutId)
  }, [copied])

  const canExtract = useMemo(() => Boolean(selectedFile) && !isExtracting, [selectedFile, isExtracting])

  const progressLabel = `${Math.round(progressPercent)}%`

  const handleFileChange = (event) => {
    const file = event.target.files?.[0]

    if (!file) return

    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      setSelectedFile(null)
      setExtractedText('')
      setProgressPercent(0)
      setProcessedPreviewUrl('')
      setErrorMessage('Please upload a valid image file (PNG, JPG, JPEG, or WEBP).')
      setStatusMessage('Invalid file type')
      return
    }

    setCopied(false)
    setErrorMessage('')
    setStatusMessage('Menu image loaded and ready')
    setSelectedFile(file)
    setExtractedText('')
    setRegionCount(0)
    setProgressPercent(0)
  }

  const handleExtractText = async () => {
    if (!selectedFile) {
      setErrorMessage('Upload an image to start OCR.')
      return
    }

    setIsExtracting(true)
    setErrorMessage('')
    setProgressPercent(0)
    setCopied(false)
    setStatusMessage('Preparing menu OCR pipeline...')

    try {
      const imageElement = await loadImageFromFile(selectedFile)

      setStatusMessage('Preprocessing image...')
      const processedCanvas = preprocessImageToCanvas(imageElement, settings)
      setProcessedPreviewUrl(processedCanvas.toDataURL('image/png'))
      setProgressPercent(12)

      setStatusMessage(settings.useTemplateRegions ? 'Using template menu sections...' : 'Detecting menu columns...')

      const regions = settings.useTemplateRegions
        ? getTemplateRegions(processedCanvas.width, processedCanvas.height, settings.menuProfile)
        : detectColumnRegions(processedCanvas, settings)

      setRegionCount(regions.length)
      setProgressPercent(20)

      const tesseractModule = await import('tesseract.js')
      const tesseract = tesseractModule.default ?? tesseractModule
      const psmModes = parsePsmModes(settings.psmModes)
      const totalWorkUnits = Math.max(1, regions.length * psmModes.length)

      const sections = []

      for (let regionIndex = 0; regionIndex < regions.length; regionIndex += 1) {
        const region = regions[regionIndex]
        const regionCanvas = extractRegionCanvas(processedCanvas, region)

        setStatusMessage(`Running OCR on ${region.label} (${regionIndex + 1}/${regions.length})...`)

        const regionText = await runRegionOcrWithModes(
          regionCanvas,
          psmModes,
          settings,
          tesseract,
          (modeIndex, modeProgress) => {
            const completedUnits = regionIndex * psmModes.length + modeIndex
            const blendedUnits = completedUnits + modeProgress
            const percent = 20 + (blendedUnits / totalWorkUnits) * 80
            setProgressPercent(Math.min(99, percent))
          },
        )

        sections.push({
          ...region,
          rawText: regionText,
          structured: parseStructuredSection(regionText, region.label),
        })
      }

      sections.sort((first, second) => {
        if (first.x === second.x) return first.y - second.y
        return first.x - second.x
      })

      const formatted = formatStructuredSections(sections.map((section) => section.structured))

      setExtractedText(formatted)
      setProgressPercent(100)
      setStatusMessage('Menu extraction complete')
    } catch (error) {
      setErrorMessage(
        'Menu OCR failed. This version is improved, but highly designed posters can still need backend OCR like Google Vision for near-perfect output.',
      )
      setStatusMessage('Extraction failed')
      console.error(error)
    } finally {
      setIsExtracting(false)
    }
  }

  const handleCopyText = async () => {
    if (!extractedText.trim()) {
      setErrorMessage('There is no extracted text to copy yet.')
      return
    }

    try {
      await navigator.clipboard.writeText(extractedText)
      setErrorMessage('')
      setCopied(true)
      setStatusMessage('Extracted text copied to clipboard')
    } catch (error) {
      setErrorMessage('Clipboard access failed. You can still copy manually from the text area.')
      console.error(error)
    }
  }

  const handleClearAll = () => {
    setSelectedFile(null)
    setExtractedText('')
    setProcessedPreviewUrl('')
    setRegionCount(0)
    setCopied(false)
    setProgressPercent(0)
    setErrorMessage('')
    setStatusMessage('Ready for menu extraction')
  }

  const updateSetting = (key, value) => {
    setSettings((currentSettings) => ({
      ...currentSettings,
      [key]: value,
    }))
  }

  return (
    <main className="relative min-h-screen overflow-hidden px-4 py-10 sm:px-6 lg:px-10">
      <div className="absolute left-[-8rem] top-[-7rem] h-72 w-72 rounded-full bg-[#d9f6f0] blur-3xl" />
      <div className="absolute right-[-8rem] top-20 h-72 w-72 rounded-full bg-[#e7f2ff] blur-3xl" />

      <div className="relative mx-auto flex w-full max-w-6xl flex-col gap-8">
        <section className="rounded-[30px] border border-white/70 bg-white/80 p-6 shadow-[0_20px_60px_rgba(17,24,39,0.08)] backdrop-blur sm:p-8">
          <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-emerald-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">
                <Sparkles size={14} />
                Menu OCR Studio
              </p>
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
                Menu text extraction, tuned for complex layouts
              </h1>
              <p className="mt-3 max-w-2xl text-sm text-slate-600 sm:text-base">
                This version is optimized for poster-style menus by slicing the image into named menu
                regions first, then parsing item-price lines under each category.
              </p>
            </div>

            <button
              type="button"
              onClick={handleClearAll}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:shadow-sm"
            >
              <Eraser size={16} />
              Clear
            </button>
          </div>

          <div className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr_1.2fr]">
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,0.06)]">
              <label
                htmlFor="imageInput"
                className="group flex min-h-[230px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-4 text-center transition hover:border-emerald-600 hover:bg-emerald-50/40"
              >
                {!originalPreviewUrl ? (
                  <>
                    <div className="mb-3 rounded-2xl bg-white p-3 text-emerald-700 shadow-sm transition group-hover:scale-105">
                      <Upload size={24} />
                    </div>
                    <p className="font-semibold text-slate-800">Upload menu image</p>
                    <p className="mt-1 text-xs text-slate-500">PNG, JPG, JPEG, WEBP only</p>
                  </>
                ) : (
                  <img
                    src={originalPreviewUrl}
                    alt="Original menu preview"
                    className="max-h-[260px] w-full rounded-xl object-contain"
                  />
                )}
              </label>

              <input
                id="imageInput"
                type="file"
                accept="image/png,image/jpeg,image/jpg,image/webp"
                className="hidden"
                onChange={handleFileChange}
              />

              {selectedFile ? (
                <div className="mt-4 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-2 font-medium text-slate-700">
                    <FileImage size={14} />
                    {selectedFile.name}
                  </span>
                </div>
              ) : (
                <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
                  <FileImage size={14} />
                  No image uploaded yet
                </div>
              )}

              <button
                type="button"
                disabled={!canExtract}
                onClick={handleExtractText}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white transition enabled:hover:bg-emerald-800 enabled:hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isExtracting ? 'Extracting menu text...' : 'Extract Menu Text'}
                <ScanText size={17} />
              </button>

              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                  <span>{statusMessage}</span>
                  <span>{progressLabel}</span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-700 to-teal-400 transition-all duration-300"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                Regions detected: <span className="font-semibold text-slate-800">{regionCount || '-'}</span>
              </div>

              {errorMessage && (
                <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {errorMessage}
                </p>
              )}
            </article>

            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,0.06)]">
              <div className="mb-4 flex items-center gap-2">
                <Settings2 size={16} className="text-slate-500" />
                <h2 className="text-lg font-semibold text-slate-900">OCR Settings</h2>
              </div>

              <div className="space-y-4">
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Upscale ({settings.upscale.toFixed(1)}x)
                  <input
                    type="range"
                    min="1"
                    max="3"
                    step="0.1"
                    value={settings.upscale}
                    onChange={(event) => updateSetting('upscale', Number(event.target.value))}
                    className="mt-2 w-full accent-emerald-700"
                  />
                </label>

                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Contrast Boost ({settings.contrastBoost})
                  <input
                    type="range"
                    min="0"
                    max="120"
                    step="1"
                    value={settings.contrastBoost}
                    onChange={(event) => updateSetting('contrastBoost', Number(event.target.value))}
                    className="mt-2 w-full accent-emerald-700"
                  />
                </label>

                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Threshold ({settings.threshold})
                  <input
                    type="range"
                    min="70"
                    max="230"
                    step="1"
                    value={settings.threshold}
                    onChange={(event) => updateSetting('threshold', Number(event.target.value))}
                    className="mt-2 w-full accent-emerald-700"
                  />
                </label>

                <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-700">
                  Template Regions Mode
                  <input
                    type="checkbox"
                    checked={settings.useTemplateRegions}
                    onChange={(event) => updateSetting('useTemplateRegions', event.target.checked)}
                    className="h-4 w-4 accent-emerald-700"
                  />
                </label>

                <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-700">
                  Invert Colors
                  <input
                    type="checkbox"
                    checked={settings.invert}
                    onChange={(event) => updateSetting('invert', event.target.checked)}
                    className="h-4 w-4 accent-emerald-700"
                  />
                </label>

                <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-700">
                  Preserve Interword Spaces
                  <input
                    type="checkbox"
                    checked={settings.preserveSpaces}
                    onChange={(event) => updateSetting('preserveSpaces', event.target.checked)}
                    className="h-4 w-4 accent-emerald-700"
                  />
                </label>

                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  PSM Modes (comma-separated)
                  <input
                    type="text"
                    value={settings.psmModes}
                    onChange={(event) => updateSetting('psmModes', event.target.value)}
                    className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 outline-none transition focus:border-emerald-700"
                    placeholder="Example: 4,6,11"
                  />
                </label>

                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Minimum Column Gap ({settings.minColumnGap}px)
                  <input
                    type="range"
                    min="10"
                    max="80"
                    step="1"
                    value={settings.minColumnGap}
                    onChange={(event) => updateSetting('minColumnGap', Number(event.target.value))}
                    className="mt-2 w-full accent-emerald-700"
                  />
                </label>

                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Minimum Region Width ({settings.minRegionWidth}px)
                  <input
                    type="range"
                    min="120"
                    max="500"
                    step="10"
                    value={settings.minRegionWidth}
                    onChange={(event) => updateSetting('minRegionWidth', Number(event.target.value))}
                    className="mt-2 w-full accent-emerald-700"
                  />
                </label>

                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Character Whitelist
                  <textarea
                    value={settings.whitelist}
                    onChange={(event) => updateSetting('whitelist', event.target.value)}
                    className="mt-2 min-h-[84px] w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700 outline-none transition focus:border-emerald-700"
                  />
                </label>
              </div>

              <div className="mt-4 rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Best for your sample image: keep Template Regions Mode on, upscale around 2.2x,
                contrast around 55–65, threshold around 160–175.
              </div>
            </article>

            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,0.06)]">
              <div className="mb-4 flex items-center justify-between gap-2">
                <h2 className="text-xl font-semibold text-slate-900">Structured Result</h2>
                <div className="flex items-center gap-2">
                  {isExtracting && <LoaderCircle className="h-4 w-4 animate-spin text-slate-500" />}
                  <button
                    type="button"
                    onClick={handleCopyText}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:shadow-sm"
                  >
                    {copied ? <CopyCheck size={15} /> : <Copy size={15} />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              <div className="mb-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 p-2">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Original</p>
                  {originalPreviewUrl ? (
                    <img
                      src={originalPreviewUrl}
                      alt="Original uploaded menu"
                      className="h-40 w-full rounded-lg object-contain"
                    />
                  ) : (
                    <div className="flex h-40 items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-500">
                      No image yet
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 p-2">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Processed</p>
                  {processedPreviewUrl ? (
                    <img
                      src={processedPreviewUrl}
                      alt="Processed OCR preview"
                      className="h-40 w-full rounded-lg object-contain"
                    />
                  ) : (
                    <div className="flex h-40 items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-500">
                      Run extraction to generate preview
                    </div>
                  )}
                </div>
              </div>

              <textarea
                value={extractedText}
                onChange={(event) => setExtractedText(event.target.value)}
                placeholder="Structured menu text will appear here..."
                className="min-h-[360px] w-full resize-y rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800 outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/20"
              />

              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <div className="mb-1 flex items-center gap-2 font-semibold text-slate-700">
                  <SplitSquareVertical size={14} />
                  Why this version is better
                </div>
                It reads the image by menu sections first, then tries to turn each section into
                item-price rows under a relevant category instead of merging the whole poster into one
                noisy OCR block.
              </div>
            </article>
          </div>
        </section>

        {!selectedFile && (
          <section className="rounded-3xl border border-dashed border-slate-300 bg-white/70 p-8 text-center shadow-[0_16px_40px_rgba(15,23,42,0.05)]">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
              <Upload size={22} />
            </div>
            <h3 className="text-xl font-semibold text-slate-900">Start with a menu image</h3>
            <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">
              Upload a menu poster, keep template regions turned on, and this app will try to group
              extracted items under their matching menu categories.
            </p>
          </section>
        )}
      </div>
    </main>
  )
}

function App() {
  return <OCRImageToText />
}

export default App