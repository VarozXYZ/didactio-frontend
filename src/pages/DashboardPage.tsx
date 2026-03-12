import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, SVGProps } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { loadAuthSession } from '../services/auth.storage'
import {
    createCourse,
    exportCoursePdf,
    getCourse,
    listCourses,
    regenerateCourse,
    resumeCourse,
} from '../services/course.api'
import type {
    AIProvider,
    ContentLength,
    Course,
    CourseLevel,
    CourseModule,
    Tone,
    Technicality,
} from '../services/course.api'

type CreateCourseFormState = {
    topic: string
    level: CourseLevel
    provider: AIProvider
    contentLength: ContentLength
    tone: Tone
    technicality: Technicality
    language: string
    additionalContext: string
    numLessons: string
    maxMinutes: string
}

type ChapterState = 'ready' | 'generating' | 'failed' | 'queued'

type ChapterViewModel = {
    id: string
    index: number
    title: string
    summary: string
    content: string
    readingMinutes: number
    wordCount: number
    keyPoints: string[]
    status: ChapterState
    durationLabel: string
}

type ActivityItem = {
    id: string
    title: string
    actor: string
    time: string
}

type ParsedBlock =
    | { type: 'heading'; text: string }
    | { type: 'subheading'; text: string }
    | { type: 'list'; items: string[] }
    | { type: 'paragraph'; text: string }

const defaultCourseFormState: CreateCourseFormState = {
    topic: '',
    level: 'beginner',
    provider: 'deepseek',
    contentLength: 'short',
    tone: 'neutral',
    technicality: 'intermediate',
    language: 'English',
    additionalContext: '',
    numLessons: '4',
    maxMinutes: '600',
}

const generatingStatuses = new Set(['filtering_prompt', 'generating_syllabus', 'generating_content'])
const DASHBOARD_INITIAL_LOAD_DEBOUNCE_MS = 1500
const lastDashboardLoadByUser = new Map<string, number>()
const EXAMPLE_COURSE_ID = 'example-demo-unit'
const EXAMPLE_COURSE_UPDATED_AT = '2026-03-12T08:30:00.000Z'

const exampleModules: CourseModule[] = [
    {
        title: 'Why learning systems matter',
        overview: 'Frame the unit around learning design, clear intent, and the role of AI as a teaching assistant.',
        estimated_duration_minutes: 75,
        summary: 'Students establish the purpose of structured didactic planning and identify where AI can accelerate teacher workflow without replacing pedagogical judgment.',
        generatedContent: `## Framing the didactic unit
Learning design begins with intent. Before choosing activities, tools, or assessments, teachers need a clear answer to a simple question: what should students understand and be able to do by the end of the unit?

In this example, the class explores how structured didactic planning helps teachers translate curriculum goals into a sequence of meaningful learning experiences. The unit also introduces AI as a support layer. Rather than acting as the author of the classroom, AI is positioned as a co-pilot that helps teachers draft explanations, pace lessons, generate activities, and refine materials.

### Core ideas
- A unit becomes stronger when outcomes, instruction, and assessment are aligned.
- Students benefit when each lesson makes the next one easier to enter.
- AI is most useful when the teacher defines the pedagogical direction first.

Teachers can model this explicitly. They can show students how a topic is broken into stages, why those stages appear in a particular order, and how each task contributes to mastery. That transparency reduces cognitive noise and increases learner confidence.`,
        lessons: [
            {
                title: 'The anatomy of a didactic unit',
                content_outline: ['Explain the function of outcomes, activities, and assessment', 'Differentiate planning from improvisation'],
            },
            {
                title: 'AI as a support layer',
                content_outline: ['Position AI as an assistant rather than an authority', 'Define the teacher role in validating outputs'],
            },
        ],
    },
    {
        title: 'Designing the learning sequence',
        overview: 'Move from big goals to chapter-by-chapter pacing, examples, and checkpoints.',
        estimated_duration_minutes: 95,
        summary: 'This chapter turns abstract goals into a teachable sequence through scaffolding, exemplification, and low-friction formative assessment.',
        generatedContent: `## Designing the sequence
Once the instructional goal is clear, the next step is sequencing. Good sequencing does not simply divide content into equal-sized lessons. It organizes learning so that students move from orientation to guided practice and then toward independent transfer.

Teachers can begin with an accessible anchor experience: a question, a short scenario, or a familiar classroom problem. This opening gives students a reason to care about the content before terminology appears. From there, the teacher introduces the central concept, models how it works, and offers a worked example.

### A useful progression
1. Activate prior knowledge with a short prompt or contrast.
2. Introduce the concept using one strong example.
3. Guide students through practice with visible support.
4. Check understanding before complexity increases.

The sequence should feel cumulative. Each lesson should remove a little support while preserving clarity. When students reach the final task, they should recognize it as a natural extension of the work they have already rehearsed.`,
        lessons: [
            {
                title: 'Scaffold before complexity',
                content_outline: ['Use prior knowledge to anchor new instruction', 'Sequence from modeled to independent work'],
            },
            {
                title: 'Add formative checkpoints',
                content_outline: ['Introduce low-stakes checks for understanding', 'Use evidence to adjust pacing'],
            },
        ],
    },
    {
        title: 'Assessment and reflection',
        overview: 'Close the unit with authentic evidence of learning and teacher reflection loops.',
        estimated_duration_minutes: 80,
        summary: 'The final chapter shows how assessment, revision, and reflection keep the unit coherent and make future iterations stronger.',
        generatedContent: `## Assessment with purpose
Assessment should answer a practical question: what evidence will convince us that students can apply the learning goal in context? When teachers design that evidence early, the rest of the unit becomes more coherent.

A strong closing task often asks students to synthesize rather than repeat. They might explain a concept to a new audience, compare two approaches, or solve a novel problem using the unit's central ideas. The exact format matters less than the alignment between the task and the intended learning.

### Reflection loop
- Review which lesson transitions felt smooth and which created confusion.
- Identify where AI-generated materials saved time and where they needed heavy revision.
- Capture one change that would make the next iteration more effective.

The value of the unit does not end at delivery. Reflection turns a one-time teaching sequence into an improving system. That is where tools like Didactio become especially useful: they preserve structure, revisions, and patterns that teachers can reuse with confidence.`,
        lessons: [
            {
                title: 'Build evidence of learning',
                content_outline: ['Align assessment with the original unit goal', 'Favor synthesis over repetition'],
            },
            {
                title: 'Reflect and iterate',
                content_outline: ['Record what worked and what should change', 'Use saved revisions to improve the next run'],
            },
        ],
    },
]

const EXAMPLE_COURSE: Course = {
    _id: EXAMPLE_COURSE_ID,
    owner: 'example',
    status: 'ready',
    provider: 'openai',
    contentLength: 'long',
    tone: 'professional',
    technicality: 'intermediate',
    language: 'English',
    additionalContext: 'Preview-only sample unit for visualizing the redesigned dashboard.',
    originalPrompt: 'Create a polished sample unit about designing didactic learning experiences with AI support.',
    improvedPrompt: 'Build a teacher-facing sample unit that demonstrates how Didactio structures planning, pacing, and assessment.',
    level: 'intermediate',
    syllabus: {
        topic: 'AI-assisted didactic design',
        title: 'Designing Better Learning Units with AI Support',
        keywords: 'didactic design, AI, learning sequence, pedagogy, assessment',
        description: 'An example unit that demonstrates how the redesigned dashboard looks when a full course with generated chapters is loaded.',
        total_duration_minutes: 250,
        modules: exampleModules.map((module) => ({ ...module })),
    },
    modules: exampleModules.map((module) => ({ ...module })),
    iterationSummaries: ['Initial visual preview unit seeded locally for dashboard review.'],
    createdAt: '2026-03-10T09:00:00.000Z',
    updatedAt: EXAMPLE_COURSE_UPDATED_AT,
}

function getCourseTitle(course: Course | null | undefined): string {
    if (!course) return 'Untitled unit'
    return course.syllabus?.title || course.improvedPrompt || course.originalPrompt || 'Untitled unit'
}

function getCourseDescription(course: Course | null | undefined): string {
    if (!course) return 'Select a unit to inspect its structure, draft content, and generation status.'
    return course.syllabus?.description || course.improvedPrompt || course.originalPrompt
}

function formatCourseStatus(status: Course['status'] | null | undefined): string {
    switch (status) {
        case 'draft':
            return 'Draft'
        case 'filtering_prompt':
        case 'generating_syllabus':
        case 'generating_content':
            return 'Generating'
        case 'ready':
            return 'Ready'
        case 'error':
            return 'Needs review'
        default:
            return 'Idle'
    }
}

function getStatusBadgeClasses(status: Course['status'] | null | undefined): string {
    switch (status) {
        case 'ready':
            return 'bg-[#4ADE80]/12 text-[#2D8F4B]'
        case 'error':
            return 'bg-[#FEE2E2] text-[#B91C1C]'
        case 'filtering_prompt':
        case 'generating_syllabus':
        case 'generating_content':
            return 'bg-[#FFF7E8] text-[#B7791F]'
        default:
            return 'bg-[#F5F5F7] text-[#86868B]'
    }
}

function sanitizeLine(line: string): string {
    return line.replace(/^[*-]\s+/, '').replace(/^\d+[\.\)]\s+/, '').trim()
}

function parseContent(content: string): ParsedBlock[] {
    if (!content.trim()) return []

    return content
        .split(/\n\s*\n/)
        .map((block) => block.trim())
        .filter(Boolean)
        .map((block) => {
            const lines = block.split('\n').map((line) => line.trim()).filter(Boolean)
            if (lines.length === 0) return { type: 'paragraph', text: '' } satisfies ParsedBlock

            if (lines.every((line) => /^([*-]|\d+[\.\)])\s+/.test(line))) {
                return { type: 'list', items: lines.map(sanitizeLine).filter(Boolean) } satisfies ParsedBlock
            }

            const firstLine = lines[0]
            if (firstLine.startsWith('### ')) {
                return { type: 'subheading', text: firstLine.replace(/^###\s+/, '') } satisfies ParsedBlock
            }
            if (firstLine.startsWith('## ') || firstLine.startsWith('# ')) {
                return { type: 'heading', text: firstLine.replace(/^#{1,2}\s+/, '') } satisfies ParsedBlock
            }

            return { type: 'paragraph', text: lines.join(' ') } satisfies ParsedBlock
        })
        .filter((block) => (block.type === 'list' ? block.items.length > 0 : Boolean(block.text.trim())))
}

function getEstimatedReadingMinutes(text: string, fallbackMinutes?: number): number {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0
    if (words > 0) return Math.max(1, Math.round(words / 180))
    if (fallbackMinutes && Number.isFinite(fallbackMinutes)) return Math.max(1, Math.round(fallbackMinutes / 12))
    return 1
}

function formatDuration(minutes?: number): string {
    if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return 'Flexible pacing'
    if (minutes < 60) return `${Math.round(minutes)} min`
    const hours = Math.floor(minutes / 60)
    const remainingMinutes = Math.round(minutes % 60)
    if (remainingMinutes === 0) return `${hours} hr`
    return `${hours} hr ${remainingMinutes} min`
}

function inferChapterState(
    module: CourseModule,
    index: number,
    courseStatus: Course['status'] | null,
    modules: CourseModule[]
): ChapterState {
    if (module.generatedContent?.trim()) return 'ready'
    if (courseStatus === 'error') return 'failed'
    if (courseStatus === 'ready') return 'ready'
    if (courseStatus && generatingStatuses.has(courseStatus)) {
        const firstIncompleteIndex = modules.findIndex((item) => !item.generatedContent?.trim())
        return firstIncompleteIndex === -1 || firstIncompleteIndex === index ? 'generating' : 'queued'
    }
    return 'queued'
}

function formatTimelineTime(isoDate: string): string {
    const date = new Date(isoDate)
    if (Number.isNaN(date.getTime())) return 'Unknown'

    const diff = Date.now() - date.getTime()
    const oneHour = 60 * 60 * 1000
    const oneDay = 24 * oneHour

    if (diff < oneHour) return `${Math.max(1, Math.round(diff / (60 * 1000)))} min ago`
    if (diff < oneDay) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    if (diff < oneDay * 2) return 'Yesterday'
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function buildActivityItems(course: Course | null, chapter: ChapterViewModel | null): ActivityItem[] {
    if (!course) return []

    const items: ActivityItem[] = []
    if (chapter?.status === 'generating') {
        items.push({ id: 'generating', title: `Generating ${chapter.title}`, actor: 'Didactio AI', time: 'Live' })
    }
    if (course.updatedAt) {
        items.push({
            id: 'updated',
            title: chapter?.content ? 'Latest draft updated' : 'Course status refreshed',
            actor: course.provider === 'openai' ? 'OpenAI' : 'DeepSeek',
            time: formatTimelineTime(course.updatedAt),
        })
    }
    if (course.iterationSummaries[0]) {
        items.push({ id: 'iteration', title: 'Previous revision stored', actor: 'Didactio', time: formatTimelineTime(course.updatedAt) })
    }
    items.push({ id: 'created', title: 'Unit created', actor: 'You', time: formatTimelineTime(course.createdAt) })
    return items.slice(0, 3)
}

function getDisplayName(name: string | undefined, email: string): string {
    const trimmedName = name?.trim()
    return trimmedName || email
}

function ChevronLeftIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    )
}

function ChevronRightIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    )
}

function ArrowLeftIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M19 12H5" strokeLinecap="round" />
            <path d="M11 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    )
}

function SparklesIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" strokeLinejoin="round" />
            <path d="M19 3l.7 2 .3.3 2 .7-2 .7-.3.3-.7 2-.7-2-.3-.3-2-.7 2-.7.3-.3.7-2z" strokeLinejoin="round" />
        </svg>
    )
}

function LayoutIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
            <path d="M9 4v16" />
            <path d="M9 10h11.5" />
        </svg>
    )
}

function ShareIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <circle cx="18" cy="5" r="2.5" />
            <circle cx="6" cy="12" r="2.5" />
            <circle cx="18" cy="19" r="2.5" />
            <path d="M8.2 11l7.5-4.4" />
            <path d="M8.2 13l7.5 4.4" />
        </svg>
    )
}

function SettingsIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M12 8.5A3.5 3.5 0 1 0 12 15.5A3.5 3.5 0 1 0 12 8.5z" />
            <path d="M19.4 15a1 1 0 0 0 .2 1.1l.1.1a1 1 0 0 1 0 1.4l-1.1 1.1a1 1 0 0 1-1.4 0l-.1-.1a1 1 0 0 0-1.1-.2 1 1 0 0 0-.6.9V20a1 1 0 0 1-1 1h-1.6a1 1 0 0 1-1-1v-.2a1 1 0 0 0-.7-.9 1 1 0 0 0-1 .2l-.2.1a1 1 0 0 1-1.4 0l-1.1-1.1a1 1 0 0 1 0-1.4l.1-.1a1 1 0 0 0 .2-1.1 1 1 0 0 0-.9-.6H4a1 1 0 0 1-1-1v-1.6a1 1 0 0 1 1-1h.2a1 1 0 0 0 .9-.7 1 1 0 0 0-.2-1l-.1-.2a1 1 0 0 1 0-1.4L5.9 4.9a1 1 0 0 1 1.4 0l.1.1a1 1 0 0 0 1.1.2 1 1 0 0 0 .6-.9V4a1 1 0 0 1 1-1h1.6a1 1 0 0 1 1 1v.2a1 1 0 0 0 .7.9 1 1 0 0 0 1-.2l.2-.1a1 1 0 0 1 1.4 0l1.1 1.1a1 1 0 0 1 0 1.4l-.1.1a1 1 0 0 0-.2 1.1 1 1 0 0 0 .9.6h.2a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1h-.2a1 1 0 0 0-.9.6z" />
        </svg>
    )
}

function RefreshIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M20 7v5h-5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M4 17v-5h5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M7.5 8.5A7 7 0 0 1 20 12" strokeLinecap="round" />
            <path d="M16.5 15.5A7 7 0 0 1 4 12" strokeLinecap="round" />
        </svg>
    )
}

function EyeIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
            <circle cx="12" cy="12" r="3" />
        </svg>
    )
}

function DotsIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
        </svg>
    )
}

function CheckIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" {...props}>
            <circle cx="12" cy="12" r="9" />
            <path d="M8.5 12.2l2.2 2.2 4.8-5.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    )
}

function LoaderIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M21 12a9 9 0 1 1-4.5-7.8" strokeLinecap="round" />
        </svg>
    )
}

function AlertIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5.5" strokeLinecap="round" />
            <circle cx="12" cy="16.8" r="1" fill="currentColor" stroke="none" />
        </svg>
    )
}

function FileIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M8 3.5h6l4 4V20a1 1 0 0 1-1 1H8a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2z" />
            <path d="M14 3.5V8h4" />
            <path d="M9 12h6" />
            <path d="M9 16h6" />
        </svg>
    )
}

function TargetIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <circle cx="12" cy="12" r="8" />
            <circle cx="12" cy="12" r="4" />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
        </svg>
    )
}

function ClockIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M12 7.5V12l3 2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    )
}

function SendIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
            <path d="M21 3L10 14" strokeLinecap="round" />
            <path d="M21 3l-7 18-4-7-7-4 18-7z" strokeLinejoin="round" />
        </svg>
    )
}

function DashboardPage() {
    const navigate = useNavigate()
    const [searchParams, setSearchParams] = useSearchParams()
    const session = useMemo(() => loadAuthSession(), [])
    const hasSession = Boolean(session?.accessToken)
    const sessionUserId = session?.user.id ?? null
    const sharedCourseId = searchParams.get('course')
    const isExamplePreviewRoute = sharedCourseId === EXAMPLE_COURSE_ID
    const [courses, setCourses] = useState<Course[]>([])
    const [activeCourseId, setActiveCourseId] = useState<string | null>(searchParams.get('course'))
    const [activeCourse, setActiveCourse] = useState<Course | null>(null)
    const [selectedModuleIndex, setSelectedModuleIndex] = useState<number | null>(null)
    const [instruction, setInstruction] = useState('')
    const [courseForm, setCourseForm] = useState<CreateCourseFormState>(defaultCourseFormState)
    const [isSidebarOpen, setIsSidebarOpen] = useState(true)
    const [isInspectorOpen, setIsInspectorOpen] = useState(true)
    const [isCourseLibraryOpen, setIsCourseLibraryOpen] = useState(false)
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
    const [isLoadingCourses, setIsLoadingCourses] = useState(false)
    const [isLoadingCourse, setIsLoadingCourse] = useState(false)
    const [isCreatingCourse, setIsCreatingCourse] = useState(false)
    const [isRegenerating, setIsRegenerating] = useState(false)
    const [isResuming, setIsResuming] = useState(false)
    const [isExporting, setIsExporting] = useState(false)
    const [errorMessage, setErrorMessage] = useState<string | null>(null)
    const [noticeMessage, setNoticeMessage] = useState<string | null>(null)
    const instructionInputRef = useRef<HTMLInputElement | null>(null)

    useEffect(() => {
        if (!hasSession && !isExamplePreviewRoute) {
            navigate('/login', { replace: true })
        }
    }, [hasSession, isExamplePreviewRoute, navigate])

    useEffect(() => {
        if (!hasSession) return
        if (sessionUserId) {
            const now = Date.now()
            const lastLoadedAt = lastDashboardLoadByUser.get(sessionUserId) ?? 0
            if (now - lastLoadedAt < DASHBOARD_INITIAL_LOAD_DEBOUNCE_MS) return
            lastDashboardLoadByUser.set(sessionUserId, now)
        }

        let ignore = false
        setIsLoadingCourses(true)
        listCourses()
            .then((loaded) => {
                if (ignore) return
                setCourses(loaded)
                setActiveCourseId((current) => {
                    if (sharedCourseId === EXAMPLE_COURSE_ID) return EXAMPLE_COURSE_ID
                    if (sharedCourseId && loaded.some((course) => course._id === sharedCourseId)) return sharedCourseId
                    if (current && loaded.some((course) => course._id === current)) return current
                    return loaded[0]?._id ?? EXAMPLE_COURSE_ID
                })
            })
            .catch((error) => {
                if (!ignore) {
                    setErrorMessage(error instanceof Error ? error.message : 'Unable to load courses.')
                    setActiveCourseId((current) => current || EXAMPLE_COURSE_ID)
                }
            })
            .finally(() => {
                if (!ignore) setIsLoadingCourses(false)
            })

        return () => {
            ignore = true
        }
    }, [hasSession, sessionUserId, sharedCourseId])

    useEffect(() => {
        if (sharedCourseId === EXAMPLE_COURSE_ID) {
            setActiveCourseId(EXAMPLE_COURSE_ID)
            return
        }
        if (!sharedCourseId) return
        if (!courses.some((course) => course._id === sharedCourseId)) return
        setActiveCourseId((current) => (current === sharedCourseId ? current : sharedCourseId))
    }, [courses, sharedCourseId])

    useEffect(() => {
        if (activeCourseId === EXAMPLE_COURSE_ID) {
            setActiveCourse(EXAMPLE_COURSE)
            setIsLoadingCourse(false)
            return
        }
        if (!hasSession || !activeCourseId) {
            setActiveCourse(null)
            return
        }

        let ignore = false
        setIsLoadingCourse(true)
        getCourse(activeCourseId)
            .then((course) => {
                if (ignore) return
                setActiveCourse(course)
                setCourses((previous) => previous.map((item) => (item._id === course._id ? course : item)))
            })
            .catch((error) => {
                if (!ignore) setErrorMessage(error instanceof Error ? error.message : 'Unable to load course.')
            })
            .finally(() => {
                if (!ignore) setIsLoadingCourse(false)
            })

        return () => {
            ignore = true
        }
    }, [activeCourseId, hasSession])

    const setSearchParamsRef = useRef(setSearchParams)
    setSearchParamsRef.current = setSearchParams

    useEffect(() => {
        if (!activeCourseId) {
            if (sharedCourseId) setSearchParamsRef.current({}, { replace: true })
            return
        }
        if (sharedCourseId === activeCourseId) return
        setSearchParamsRef.current({ course: activeCourseId }, { replace: true })
    }, [activeCourseId, sharedCourseId])

    useEffect(() => {
        if (!activeCourseId || !activeCourse || !generatingStatuses.has(activeCourse.status)) return

        const interval = window.setInterval(async () => {
            try {
                const refreshed = await getCourse(activeCourseId)
                setActiveCourse(refreshed)
                setCourses((previous) => previous.map((item) => (item._id === refreshed._id ? refreshed : item)))
            } catch {
                // Ignore transient polling errors.
            }
        }, 5000)

        return () => window.clearInterval(interval)
    }, [activeCourse, activeCourseId])

    useEffect(() => {
        if (!noticeMessage) return
        const timeout = window.setTimeout(() => setNoticeMessage(null), 3200)
        return () => window.clearTimeout(timeout)
    }, [noticeMessage])

    const modules = useMemo(() => {
        if (!activeCourse) return []
        const syllabusModules = activeCourse.syllabus?.modules || []
        if (syllabusModules.length === 0) return activeCourse.modules

        return syllabusModules.map((module, index) => {
            const generated =
                activeCourse.modules.find((item) => item.title === module.title) || activeCourse.modules[index]
            return {
                ...module,
                generatedContent: generated?.generatedContent,
                summary: generated?.summary || module.overview,
            }
        })
    }, [activeCourse])

    const chapters = useMemo<ChapterViewModel[]>(() => {
        return modules.map((module, index) => {
            const content =
                module.generatedContent?.trim() ||
                module.lessons
                    .map((lesson) => lesson.content?.trim())
                    .filter(Boolean)
                    .join('\n\n') ||
                ''
            const keyPoints = Array.from(
                new Set(
                    module.lessons
                        .flatMap((lesson) => lesson.content_outline || [])
                        .map((item) => item.trim())
                        .filter(Boolean)
                )
            ).slice(0, 4)
            const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0

            return {
                id: `${module.title}-${index}`,
                index,
                title: module.title,
                summary: module.summary || module.overview || 'No summary available yet.',
                content,
                readingMinutes: getEstimatedReadingMinutes(content, module.estimated_duration_minutes),
                wordCount,
                keyPoints,
                status: inferChapterState(module, index, activeCourse?.status ?? null, modules),
                durationLabel: formatDuration(module.estimated_duration_minutes),
            }
        })
    }, [activeCourse?.status, modules])

    useEffect(() => {
        if (chapters.length === 0) {
            setSelectedModuleIndex(null)
            return
        }

        setSelectedModuleIndex((current) => {
            if (current !== null && current < chapters.length) return current
            return 0
        })
    }, [chapters])

    const activeChapter = selectedModuleIndex === null ? null : chapters[selectedModuleIndex] || null
    const isExampleCourse = activeCourse?._id === EXAMPLE_COURSE_ID
    const displayName = session ? getDisplayName(session.user.name, session.user.email) : 'Preview mode'
    const userInitial = displayName.charAt(0).toUpperCase()
    const completedChapters = chapters.filter((chapter) => chapter.status === 'ready').length
    const progress =
        chapters.length === 0
            ? 0
            : activeCourse?.status === 'ready'
                ? 100
                : Math.round((completedChapters / chapters.length) * 100)
    const parsedBlocks = useMemo(() => parseContent(activeChapter?.content || ''), [activeChapter?.content])
    const activityItems = useMemo(() => buildActivityItems(activeCourse, activeChapter), [activeCourse, activeChapter])
    const courseLibraryItems = useMemo(
        () => [EXAMPLE_COURSE, ...[...courses].filter((course) => course._id !== EXAMPLE_COURSE_ID).sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime())],
        [courses]
    )

    async function refreshCourses(preferredId?: string) {
        const loaded = await listCourses(true)
        setCourses(loaded)
        setActiveCourseId((current) => {
            if (preferredId && loaded.some((course) => course._id === preferredId)) return preferredId
            if (current && loaded.some((course) => course._id === current)) return current
            return loaded[0]?._id ?? EXAMPLE_COURSE_ID
        })
    }

    async function handleCreateCourse(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setErrorMessage(null)

        if (!courseForm.topic.trim()) {
            setErrorMessage('Course topic is required.')
            return
        }

        setIsCreatingCourse(true)
        try {
            const numLessons = Number(courseForm.numLessons)
            const maxMinutes = Number(courseForm.maxMinutes)
            const created = await createCourse({
                topic: courseForm.topic.trim(),
                level: courseForm.level,
                provider: courseForm.provider,
                contentLength: courseForm.contentLength,
                tone: courseForm.tone,
                technicality: courseForm.technicality,
                language: courseForm.language.trim() || 'English',
                additionalContext: courseForm.additionalContext.trim() || undefined,
                options: {
                    numLessons: Number.isFinite(numLessons) && numLessons > 0 ? Math.floor(numLessons) : undefined,
                    maxMinutes: Number.isFinite(maxMinutes) && maxMinutes > 0 ? Math.floor(maxMinutes) : undefined,
                },
            })
            await refreshCourses(created._id)
            setCourseForm(defaultCourseFormState)
            setIsCreateModalOpen(false)
            setIsCourseLibraryOpen(false)
            setNoticeMessage('Course generation started.')
        } catch (error) {
            setErrorMessage(error instanceof Error ? error.message : 'Unable to create course.')
        } finally {
            setIsCreatingCourse(false)
        }
    }

    async function handleRegenerate(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setErrorMessage(null)

        if (activeCourseId === EXAMPLE_COURSE_ID) {
            setNoticeMessage('The example unit is a read-only preview.')
            return
        }
        if (!activeCourseId || !activeCourse || !instruction.trim()) return
        const moduleIndex = selectedModuleIndex ?? 0
        if (!modules[moduleIndex]) return

        setIsRegenerating(true)
        try {
            await regenerateCourse(activeCourseId, {
                moduleIndex,
                context: instruction.trim(),
                provider: activeCourse.provider,
            })
            const refreshed = await getCourse(activeCourseId)
            setActiveCourse(refreshed)
            setCourses((previous) => previous.map((item) => (item._id === refreshed._id ? refreshed : item)))
            setInstruction('')
            setNoticeMessage('Regeneration request sent.')
        } catch (error) {
            setErrorMessage(error instanceof Error ? error.message : 'Unable to regenerate module.')
        } finally {
            setIsRegenerating(false)
        }
    }

    async function handleResume() {
        if (activeCourseId === EXAMPLE_COURSE_ID) {
            setNoticeMessage('The example unit is already a completed preview.')
            return
        }
        if (!activeCourseId || !activeCourse) return

        setIsResuming(true)
        try {
            await resumeCourse(activeCourseId, { provider: activeCourse.provider })
            const refreshed = await getCourse(activeCourseId)
            setActiveCourse(refreshed)
            setCourses((previous) => previous.map((item) => (item._id === refreshed._id ? refreshed : item)))
            setNoticeMessage('Resume started.')
        } catch (error) {
            setErrorMessage(error instanceof Error ? error.message : 'Unable to resume generation.')
        } finally {
            setIsResuming(false)
        }
    }

    async function handleExport() {
        if (activeCourseId === EXAMPLE_COURSE_ID) {
            setNoticeMessage('Export is disabled for the preview unit.')
            return
        }
        if (!activeCourseId) return

        setIsExporting(true)
        try {
            const { blob, filename } = await exportCoursePdf(activeCourseId)
            const url = URL.createObjectURL(blob)
            const anchor = document.createElement('a')
            anchor.href = url
            anchor.download = filename
            document.body.appendChild(anchor)
            anchor.click()
            anchor.remove()
            URL.revokeObjectURL(url)
        } catch (error) {
            setErrorMessage(error instanceof Error ? error.message : 'Unable to export course.')
        } finally {
            setIsExporting(false)
        }
    }

    async function handleShare() {
        if (!activeCourseId) return
        const url = `${window.location.origin}/dashboard?course=${activeCourseId}`

        try {
            await navigator.clipboard.writeText(url)
            setNoticeMessage('Share link copied.')
        } catch {
            setNoticeMessage(url)
        }
    }

    function handlePromptPreset(prompt: string) {
        if (activeCourseId === EXAMPLE_COURSE_ID) {
            setNoticeMessage('The example unit is static, but you can still inspect the layout.')
        }
        setInstruction(prompt)
        instructionInputRef.current?.focus()
    }

    if (!session && !isExamplePreviewRoute && activeCourseId !== EXAMPLE_COURSE_ID) return null

    return (
        <>
            <section className="dashboard-shell flex min-h-screen overflow-hidden bg-[#F5F5F7] text-[#1D1D1F]">
                <aside
                    className="relative z-20 flex h-screen shrink-0 flex-col overflow-hidden border-r border-[#E5E5E7] bg-white transition-[width] duration-300 ease-out"
                    style={{ width: isSidebarOpen ? 272 : 88 }}
                >
                    <div className={`flex shrink-0 items-center p-6 ${isSidebarOpen ? 'justify-between' : 'justify-center'}`}>
                        {isSidebarOpen ? (
                            <>
                                <div className="flex items-center gap-3">
                                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1D1D1F] text-[#4ADE80] shadow-[0_10px_24px_rgba(29,29,31,0.12)]">
                                        <SparklesIcon className="h-5 w-5" />
                                    </div>
                                    <div>
                                        <p className="text-[17px] font-semibold tracking-[-0.02em]">Didactio</p>
                                        <p className="text-[11px] uppercase tracking-[0.22em] text-[#86868B]">Editor</p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setIsSidebarOpen(false)}
                                    className="rounded-xl p-2 text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
                                    aria-label="Collapse chapter sidebar"
                                >
                                    <ChevronLeftIcon className="h-4 w-4" />
                                </button>
                            </>
                        ) : (
                            <button
                                type="button"
                                onClick={() => setIsSidebarOpen(true)}
                                className="rounded-xl p-2 text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
                                aria-label="Expand chapter sidebar"
                            >
                                <ChevronRightIcon className="h-4 w-4" />
                            </button>
                        )}
                    </div>

                    <div className={isSidebarOpen ? 'mb-6 px-6' : 'mb-6 px-3'}>
                        {isSidebarOpen ? (
                            <>
                                <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">
                                    <span>Overall Progress</span>
                                    <span>{progress}%</span>
                                </div>
                                <div className="h-2 overflow-hidden rounded-full bg-[#F1F1F3]">
                                    <div className="h-full rounded-full bg-[#4ADE80] transition-[width] duration-500 ease-out" style={{ width: `${progress}%` }} />
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setIsCourseLibraryOpen(true)}
                                    className="mt-4 flex w-full items-center justify-between rounded-2xl border border-[#E5E5E7] bg-[#F8F8FA] px-4 py-3 text-left transition hover:border-[#D7D7DB] hover:bg-white"
                                >
                                    <span>
                                        <span className="block text-[11px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Active Unit</span>
                                        <span className="mt-1 block max-w-[160px] truncate text-[14px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">
                                            {getCourseTitle(activeCourse)}
                                        </span>
                                    </span>
                                    <ChevronRightIcon className="h-4 w-4 text-[#86868B]" />
                                </button>
                            </>
                        ) : (
                            <div className="text-center text-sm font-semibold text-[#4ADE80]">{progress}%</div>
                        )}
                    </div>

                    <nav className="dashboard-scroll flex-1 space-y-1 overflow-y-auto px-3 pb-4">
                        {chapters.map((chapter) => {
                            const selected = chapter.index === selectedModuleIndex
                            const stateIcon =
                                chapter.status === 'ready' ? (
                                    <CheckIcon className="h-4 w-4 text-[#4ADE80]" />
                                ) : chapter.status === 'generating' ? (
                                    <LoaderIcon className="dashboard-spin h-4 w-4 text-[#4ADE80]" />
                                ) : chapter.status === 'failed' ? (
                                    <AlertIcon className="h-4 w-4 text-[#F87171]" />
                                ) : (
                                    <span className="h-2.5 w-2.5 rounded-full bg-[#D1D1D6]" />
                                )

                            return (
                                <button
                                    key={chapter.id}
                                    type="button"
                                    onClick={() => setSelectedModuleIndex(chapter.index)}
                                    className={`group flex w-full rounded-2xl text-left transition-all duration-200 ${isSidebarOpen ? 'items-center gap-3 px-3 py-3' : 'justify-center px-2 py-3'} ${selected ? 'bg-[#F5F5F7] text-[#1D1D1F]' : 'text-[#86868B] hover:bg-[#F5F5F7]/60 hover:text-[#1D1D1F]'}`}
                                >
                                    {isSidebarOpen ? (
                                        <>
                                            <span className="w-4 shrink-0 text-center text-[11px] font-semibold opacity-60">{chapter.index + 1}</span>
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-[14px] font-semibold tracking-[-0.01em]">{chapter.title}</span>
                                                <span className="mt-1 block truncate text-[11px] text-[#86868B]">{chapter.durationLabel}</span>
                                            </span>
                                            <span className="shrink-0">{stateIcon}</span>
                                        </>
                                    ) : (
                                        <span className={`text-sm font-semibold ${selected ? 'text-[#1D1D1F]' : 'text-[#86868B]'}`}>{chapter.index + 1}</span>
                                    )}
                                </button>
                            )
                        })}

                        {!isLoadingCourse && chapters.length === 0 && (
                            <div className={`rounded-2xl border border-dashed border-[#E5E5E7] px-4 py-5 ${isSidebarOpen ? '' : 'text-center'}`}>
                                <p className="text-[12px] leading-5 text-[#86868B]">
                                    {isSidebarOpen ? 'No chapters yet. Create a course to start generating content.' : 'No units'}
                                </p>
                            </div>
                        )}
                    </nav>

                    <div className="shrink-0 border-t border-[#E5E5E7] p-4">
                        <div className="space-y-1">
                            <button
                                type="button"
                                onClick={() => setIsCourseLibraryOpen(true)}
                                className={`flex w-full items-center rounded-xl text-[14px] text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F] ${isSidebarOpen ? 'gap-3 px-3 py-2.5' : 'justify-center py-2.5'}`}
                            >
                                <LayoutIcon className="h-4 w-4" />
                                {isSidebarOpen && <span>Units Library</span>}
                            </button>
                            <button
                                type="button"
                                onClick={handleShare}
                                disabled={!activeCourseId}
                                className={`flex w-full items-center rounded-xl text-[14px] text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F] disabled:cursor-not-allowed disabled:opacity-45 ${isSidebarOpen ? 'gap-3 px-3 py-2.5' : 'justify-center py-2.5'}`}
                            >
                                <ShareIcon className="h-4 w-4" />
                                {isSidebarOpen && <span>Share Unit</span>}
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsInspectorOpen((current) => !current)}
                                className={`flex w-full items-center rounded-xl text-[14px] text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F] ${isSidebarOpen ? 'gap-3 px-3 py-2.5' : 'justify-center py-2.5'}`}
                            >
                                <SettingsIcon className="h-4 w-4" />
                                {isSidebarOpen && <span>{isInspectorOpen ? 'Hide Insights' : 'Show Insights'}</span>}
                            </button>
                        </div>
                        {isSidebarOpen && (
                            <div className="mt-4 flex items-center justify-between rounded-2xl border border-[#E5E5E7] bg-[#FAFAFB] px-3 py-3">
                                <div className="flex min-w-0 items-center gap-3">
                                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1D1D1F] text-sm font-semibold text-white">
                                        {userInitial}
                                    </div>
                                    <div className="min-w-0">
                                        <p className="truncate text-[14px] font-semibold tracking-[-0.01em]">{displayName}</p>
                                        <p className="text-[11px] uppercase tracking-[0.18em] text-[#86868B]">{session?.user.role || 'preview'}</p>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </aside>

                <main className="flex min-h-screen min-w-0 flex-1 flex-col overflow-hidden">
                    <header className="flex h-16 shrink-0 items-center justify-between border-b border-[#E5E5E7] bg-white/90 px-6 backdrop-blur-md">
                        <div className="flex min-w-0 items-center gap-4">
                            <button
                                type="button"
                                onClick={() => navigate('/')}
                                className="rounded-xl p-2 text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
                                aria-label="Return to home"
                            >
                                <ArrowLeftIcon className="h-5 w-5" />
                            </button>
                            <div className="h-4 w-px bg-[#E5E5E7]" />
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">
                                    <span>Units</span>
                                    <ChevronRightIcon className="h-3 w-3" />
                                    <span>{activeCourse?.syllabus?.topic || activeCourse?.level || 'Workspace'}</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setIsCourseLibraryOpen(true)}
                                    className="mt-0.5 max-w-[360px] truncate text-left text-[14px] font-semibold tracking-[-0.01em] text-[#1D1D1F]"
                                >
                                    {getCourseTitle(activeCourse)}
                                </button>
                            </div>
                        </div>

                        <div className="ml-6 flex items-center gap-4">
                            <div className="hidden items-center gap-2 text-[13px] text-[#86868B] md:flex">
                                <span className={`h-2.5 w-2.5 rounded-full ${isRegenerating || generatingStatuses.has(activeCourse?.status || '') ? 'bg-[#F5B942]' : 'bg-[#4ADE80]'}`} />
                                <span>{isExampleCourse ? 'Preview mode' : isRegenerating || generatingStatuses.has(activeCourse?.status || '') ? 'Generating...' : 'Autosaved'}</span>
                            </div>
                            <div className="hidden h-4 w-px bg-[#E5E5E7] md:block" />
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => handlePromptPreset('Improve clarity, tighten the explanations, and add more concrete teaching examples.')}
                                    disabled={!activeCourseId || isExampleCourse}
                                    className="hidden items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium text-[#1D1D1F] transition hover:bg-[#F5F5F7] disabled:cursor-not-allowed disabled:opacity-45 md:flex"
                                >
                                    <RefreshIcon className="h-4 w-4 text-[#86868B]" />
                                    <span>Regenerate</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={handleExport}
                                    disabled={!activeCourseId || activeCourse?.status !== 'ready' || isExporting || isExampleCourse}
                                    className="flex items-center gap-2 rounded-full bg-[#1D1D1F] px-4 py-1.5 text-[13px] font-medium text-white transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                    <EyeIcon className="h-4 w-4" />
                                    <span>{isExporting ? 'Exporting...' : 'Export PDF'}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsInspectorOpen((current) => !current)}
                                    className="rounded-full p-1.5 text-[#86868B] transition hover:bg-[#F5F5F7] hover:text-[#1D1D1F]"
                                >
                                    <DotsIcon className="h-5 w-5" />
                                </button>
                            </div>
                        </div>
                    </header>

                    <div className="flex min-h-0 flex-1 overflow-hidden">
                        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                            <div className="dashboard-scroll flex-1 overflow-y-auto px-4 pb-24 pt-10 md:px-8">
                                {errorMessage && (
                                    <div className="mx-auto mb-5 flex w-full max-w-[900px] items-start gap-3 rounded-[24px] border border-[#FECACA] bg-[#FFF7F7] px-5 py-4 text-[#B91C1C]">
                                        <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
                                        <p className="text-sm leading-6">{errorMessage}</p>
                                    </div>
                                )}
                                {noticeMessage && (
                                    <div className="mx-auto mb-5 w-full max-w-[900px] rounded-[24px] border border-[#C7F7D1] bg-[#F4FFF6] px-5 py-4 text-sm leading-6 text-[#2D8F4B]">
                                        {noticeMessage}
                                    </div>
                                )}
                                {isExampleCourse && (
                                    <div className="mx-auto mb-5 w-full max-w-[900px] rounded-[24px] border border-[#DCEFD9] bg-[#F7FFF5] px-5 py-4 text-sm leading-6 text-[#2D8F4B]">
                                        Example unit loaded. This preview is local and read-only, so export and regeneration actions are disabled.
                                    </div>
                                )}
                                {activeCourse?.status === 'error' && (
                                    <div className="mx-auto mb-5 flex w-full max-w-[900px] items-center justify-between gap-4 rounded-[28px] border border-[#FDE68A] bg-[#FFFBEA] px-5 py-4">
                                        <div>
                                            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#B7791F]">Generation paused</p>
                                            <p className="mt-1 text-sm text-[#7C520E]">
                                                {activeCourse.errorMessage || 'The latest generation stopped before finishing this unit.'}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleResume}
                                            disabled={isResuming}
                                            className="rounded-full bg-[#1D1D1F] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-45"
                                        >
                                            {isResuming ? 'Resuming...' : 'Resume generation'}
                                        </button>
                                    </div>
                                )}
                                {!activeCourse && !isLoadingCourse && (
                                    <div className="mx-auto flex w-full max-w-[900px] items-center justify-center">
                                        <div className="w-full rounded-[32px] border border-[#E5E5E7] bg-white px-8 py-12 text-center shadow-[0_8px_40px_rgba(0,0,0,0.03)]">
                                            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#F5F5F7] text-[#86868B]">
                                                <LayoutIcon className="h-7 w-7" />
                                            </div>
                                            <h2 className="mt-6 text-[30px] font-semibold tracking-[-0.03em]">No unit selected</h2>
                                            <p className="mx-auto mt-3 max-w-[460px] text-[16px] leading-7 text-[#86868B]">
                                                Open the units library and choose a course, or create a new one to start building the dashboard around it.
                                            </p>
                                            <div className="mt-8 flex justify-center gap-3">
                                                <button
                                                    type="button"
                                                    onClick={() => setIsCourseLibraryOpen(true)}
                                                    className="rounded-full border border-[#E5E5E7] px-5 py-2.5 text-sm font-semibold text-[#1D1D1F] transition hover:bg-[#F5F5F7]"
                                                >
                                                    Browse units
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setIsCreateModalOpen(true)}
                                                    className="rounded-full bg-[#1D1D1F] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#333333]"
                                                >
                                                    Create new unit
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {activeCourse && (
                                    <div className="mx-auto w-full max-w-[900px]">
                                        <div className="rounded-[32px] border border-[#E5E5E7] bg-white px-6 py-8 shadow-[0_8px_40px_rgba(0,0,0,0.03)] md:px-10 md:py-12">
                                            <div className="mb-10 space-y-5">
                                                <div className="flex flex-wrap items-center gap-3">
                                                    <span className="rounded-full bg-[#F5F5F7] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.22em] text-[#86868B]">
                                                        Chapter {(activeChapter?.index ?? 0) + 1}
                                                    </span>
                                                    <span className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-[0.22em] ${getStatusBadgeClasses(activeCourse.status)}`}>
                                                        {activeChapter ? formatCourseStatus(activeCourse.status) : 'Idle'}
                                                    </span>
                                                    <span className="rounded-full bg-[#F5F5F7] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.22em] text-[#86868B]">
                                                        {activeCourse.provider}
                                                    </span>
                                                    {isExampleCourse && (
                                                        <span className="rounded-full bg-[#ECFDF3] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.22em] text-[#2D8F4B]">
                                                            Preview
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="max-w-[680px]">
                                                    <h1 className="text-[38px] font-semibold leading-[1.05] tracking-[-0.04em] text-[#1D1D1F] md:text-[52px]">
                                                        {activeChapter?.title || getCourseTitle(activeCourse)}
                                                    </h1>
                                                    <p className="mt-4 text-[18px] font-medium italic leading-8 text-[#86868B]">
                                                        {activeChapter?.summary || getCourseDescription(activeCourse)}
                                                    </p>
                                                </div>

                                                <div className="flex flex-wrap items-center gap-5 pt-2 text-[13px] text-[#86868B]">
                                                    <div className="flex items-center gap-2">
                                                        <ClockIcon className="h-4 w-4" />
                                                        <span>{activeChapter?.readingMinutes || 1} min read</span>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <TargetIcon className="h-4 w-4" />
                                                        <span>{activeCourse.level} level</span>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <FileIcon className="h-4 w-4" />
                                                        <span>{activeChapter?.wordCount || 0} words</span>
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="mb-10 h-px w-full bg-[#F5F5F7]" />

                                            <div className="dashboard-prose min-h-[420px]">
                                                {isLoadingCourse && !activeChapter?.content ? (
                                                    <div className="flex flex-col items-center justify-center py-28 text-center">
                                                        <LoaderIcon className="dashboard-spin h-12 w-12 text-[#4ADE80]" />
                                                        <p className="mt-5 text-sm text-[#86868B]">Loading the latest unit draft...</p>
                                                    </div>
                                                ) : activeChapter?.content ? (
                                                    parsedBlocks.map((block, index) => {
                                                        if (block.type === 'heading') return <h2 key={`${block.text}-${index}`}>{block.text}</h2>
                                                        if (block.type === 'subheading') return <h3 key={`${block.text}-${index}`}>{block.text}</h3>
                                                        if (block.type === 'list') {
                                                            return (
                                                                <ul key={`list-${index}`}>
                                                                    {block.items.map((item) => <li key={item}>{item}</li>)}
                                                                </ul>
                                                            )
                                                        }
                                                        return <p key={`${block.text}-${index}`}>{block.text}</p>
                                                    })
                                                ) : activeChapter?.status === 'generating' || generatingStatuses.has(activeCourse.status) ? (
                                                    <div className="flex flex-col items-center justify-center py-28 text-center">
                                                        <div className="relative">
                                                            <LoaderIcon className="dashboard-spin h-14 w-14 text-[#4ADE80]" />
                                                            <div className="dashboard-pulse absolute inset-0 rounded-full bg-[#4ADE80]/20 blur-xl" />
                                                        </div>
                                                        <h3 className="mt-6 text-xl font-semibold tracking-[-0.02em] text-[#1D1D1F]">AI is crafting this chapter</h3>
                                                        <p className="mt-2 max-w-[320px] text-sm leading-6 text-[#86868B]">
                                                            Synthesizing teaching structure, pacing, and lesson content for this module.
                                                        </p>
                                                    </div>
                                                ) : activeCourse.status === 'error' ? (
                                                    <div className="flex flex-col items-center justify-center py-28 text-center">
                                                        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#FEF2F2] text-[#F87171]">
                                                            <AlertIcon className="h-8 w-8" />
                                                        </div>
                                                        <h3 className="mt-6 text-xl font-semibold tracking-[-0.02em] text-[#1D1D1F]">Generation stopped</h3>
                                                        <p className="mt-2 max-w-[340px] text-sm leading-6 text-[#86868B]">
                                                            {activeCourse.errorMessage || 'We hit an issue while generating this chapter. Resume generation to continue.'}
                                                        </p>
                                                        <button
                                                            type="button"
                                                            onClick={handleResume}
                                                            disabled={isResuming}
                                                            className="mt-6 rounded-full bg-[#1D1D1F] px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-45"
                                                        >
                                                            {isResuming ? 'Resuming...' : 'Try again'}
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col items-center justify-center py-28 text-center">
                                                        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#F5F5F7] text-[#86868B]">
                                                            <FileIcon className="h-8 w-8" />
                                                        </div>
                                                        <h3 className="mt-6 text-xl font-semibold tracking-[-0.02em] text-[#1D1D1F]">Content not generated yet</h3>
                                                        <p className="mt-2 max-w-[340px] text-sm leading-6 text-[#86868B]">
                                                            This module already exists in the syllabus, but its teaching draft is still empty.
                                                        </p>
                                                    </div>
                                                )}
                                            </div>

                                            {activeChapter && activeChapter.keyPoints.length > 0 && (
                                                <div className="mt-20 border-t border-[#F5F5F7] pt-10">
                                                    <h4 className="mb-6 text-[12px] font-bold uppercase tracking-[0.2em] text-[#86868B]">
                                                        Key Learning Objectives
                                                    </h4>
                                                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                                        {activeChapter.keyPoints.map((point) => (
                                                            <div key={point} className="group flex items-start gap-4 rounded-[22px] border border-transparent bg-[#F8F8FA] p-5 transition hover:border-[#E5E5E7] hover:bg-white">
                                                                <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#4ADE80]/12 text-[#2D8F4B] transition group-hover:bg-[#4ADE80]/20">
                                                                    <CheckIcon className="h-4 w-4" />
                                                                </div>
                                                                <span className="text-[15px] font-medium leading-7 text-[#444446]">{point}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            <footer className="shrink-0 border-t border-[#E5E5E7] bg-white/85 px-4 py-4 backdrop-blur-md md:px-8">
                                <div className="mx-auto w-full max-w-[900px]">
                                    <form onSubmit={handleRegenerate} className="flex items-center gap-3">
                                        <input
                                            ref={instructionInputRef}
                                            type="text"
                                            value={instruction}
                                            onChange={(event) => setInstruction(event.target.value)}
                                            placeholder={activeChapter ? `Guide the AI on how to improve "${activeChapter.title}"...` : 'Select a chapter before sending instructions...'}
                                            className="h-14 flex-1 rounded-full border border-[#E5E5E7] bg-[#F8F8FA] px-5 text-[14px] text-[#1D1D1F] outline-none transition placeholder:text-[#A1A1AA] focus:border-[#D1D1D6] focus:bg-white"
                                        />
                                        <button
                                            type="submit"
                                            disabled={!activeCourseId || !activeChapter || isRegenerating || !instruction.trim() || isExampleCourse}
                                            className="flex h-14 w-14 items-center justify-center rounded-full bg-[#1D1D1F] text-white transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-45"
                                        >
                                            <SendIcon className="h-5 w-5" />
                                        </button>
                                    </form>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        {[
                                            'Refine the pedagogical flow and transitions.',
                                            'Add clearer examples and formative checks.',
                                            'Simplify the language for beginner learners.',
                                        ].map((prompt) => (
                                            <button
                                                key={prompt}
                                                type="button"
                                                onClick={() => handlePromptPreset(prompt)}
                                                className="rounded-full border border-[#E5E5E7] bg-white px-3 py-1.5 text-[12px] font-medium text-[#66666B] transition hover:border-[#D1D1D6] hover:bg-[#F8F8FA] hover:text-[#1D1D1F]"
                                            >
                                                {prompt}
                                            </button>
                                        ))}
                                    </div>
                                    {isExampleCourse && (
                                        <p className="mt-3 text-[12px] leading-5 text-[#86868B]">
                                            Example mode is static. Use the unit library to switch back to a real course when you want live actions.
                                        </p>
                                    )}
                                </div>
                            </footer>
                        </div>
                        {isInspectorOpen && (
                            <aside className="hidden h-screen w-[320px] shrink-0 overflow-hidden border-l border-[#E5E5E7] bg-white shadow-[-10px_0_30px_rgba(0,0,0,0.02)] xl:flex">
                                <div className="dashboard-scroll flex h-full flex-col overflow-y-auto p-8">
                                    <h3 className="mb-10 text-[11px] font-bold uppercase tracking-[0.22em] text-[#86868B]">AI Insights</h3>

                                    <div className="space-y-10">
                                        <div className="space-y-5">
                                            <h4 className="flex items-center gap-2 text-[15px] font-semibold text-[#1D1D1F]">
                                                <SparklesIcon className="h-4 w-4 text-[#4ADE80]" />
                                                <span>Authoring Tools</span>
                                            </h4>
                                            <div className="grid gap-2.5">
                                                {[
                                                    {
                                                        icon: SparklesIcon,
                                                        title: 'Simplify language',
                                                        desc: 'Adapt this chapter for base level learners',
                                                        accent: 'text-[#4ADE80]',
                                                        prompt: 'Rewrite this chapter with simpler language and shorter explanations for beginner learners.',
                                                    },
                                                    {
                                                        icon: TargetIcon,
                                                        title: 'Generate quiz',
                                                        desc: 'Add 3 quick formative assessment questions',
                                                        accent: 'text-[#86868B]',
                                                        prompt: 'Add three short formative assessment questions aligned with the learning objectives.',
                                                    },
                                                    {
                                                        icon: RefreshIcon,
                                                        title: 'Tighten pacing',
                                                        desc: 'Reduce repetition and improve progression',
                                                        accent: 'text-[#86868B]',
                                                        prompt: 'Tighten the pacing, remove repetition, and improve the progression between key ideas.',
                                                    },
                                                ].map((item) => (
                                                    <button
                                                        key={item.title}
                                                        type="button"
                                                        onClick={() => handlePromptPreset(item.prompt)}
                                                        className="flex w-full items-center gap-4 rounded-[20px] border border-[#F1F1F3] p-4 text-left transition hover:border-[#E5E5E7] hover:bg-[#F8F8FA]"
                                                    >
                                                        <item.icon className={`h-5 w-5 ${item.accent}`} />
                                                        <span className="flex flex-col">
                                                            <span className="text-[13px] font-semibold text-[#1D1D1F]">{item.title}</span>
                                                            <span className="text-[11px] leading-5 text-[#86868B]">{item.desc}</span>
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="space-y-5">
                                            <h4 className="text-[15px] font-semibold text-[#1D1D1F]">Pedagogical Data</h4>
                                            <div className="space-y-4 rounded-[24px] border border-[#E5E5E7]/60 bg-[#F8F8FA] p-5">
                                                <div className="flex items-center justify-between text-[13px]">
                                                    <span className="font-medium text-[#86868B]">Difficulty Level</span>
                                                    <span className="font-semibold text-[#1D1D1F]">{activeCourse?.level || 'Unknown'}</span>
                                                </div>
                                                <div className="flex items-center justify-between text-[13px]">
                                                    <span className="font-medium text-[#86868B]">Content Length</span>
                                                    <span className="font-semibold text-[#4ADE80]">{activeCourse?.contentLength || 'Pending'}</span>
                                                </div>
                                                <div className="flex items-center justify-between text-[13px]">
                                                    <span className="font-medium text-[#86868B]">Revision Hash</span>
                                                    <span className="rounded border border-[#E5E5E7] bg-white px-2 py-1 font-mono text-[11px] text-[#1D1D1F]">
                                                        {activeCourse ? `0x${activeCourse._id.slice(-6).toUpperCase()}` : '0x000000'}
                                                    </span>
                                                </div>
                                                <div className="flex items-center justify-between text-[13px]">
                                                    <span className="font-medium text-[#86868B]">Tone</span>
                                                    <span className="font-semibold text-[#1D1D1F]">{activeCourse?.tone || 'Neutral'}</span>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex-1 space-y-5">
                                            <h4 className="text-[15px] font-semibold text-[#1D1D1F]">Activity</h4>
                                            <div className="space-y-6">
                                                {activityItems.map((item, index) => (
                                                    <div key={item.id} className="flex gap-4">
                                                        <div className="flex flex-col items-center">
                                                            <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E5E5E7] bg-[#F5F5F7] text-[#86868B]">
                                                                {index === 0 ? <SparklesIcon className="h-4 w-4" /> : index === 1 ? <FileIcon className="h-4 w-4" /> : <LayoutIcon className="h-4 w-4" />}
                                                            </div>
                                                            {index !== activityItems.length - 1 && <div className="my-2 w-px flex-1 bg-[#E5E5E7]" />}
                                                        </div>
                                                        <div className="pt-0.5">
                                                            <p className="text-[12px] font-semibold text-[#1D1D1F]">{item.title}</p>
                                                            <p className="mt-1 text-[11px] text-[#86868B]">{item.actor} • {item.time}</p>
                                                        </div>
                                                    </div>
                                                ))}
                                                {activityItems.length === 0 && (
                                                    <p className="text-[12px] leading-6 text-[#86868B]">Activity appears here once a unit is loaded.</p>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </aside>
                        )}
                    </div>
                </main>
            </section>

            {isCourseLibraryOpen && (
                <div className="fixed inset-0 z-40 flex bg-[#111111]/28 backdrop-blur-[2px]">
                    <button type="button" className="h-full flex-1" onClick={() => setIsCourseLibraryOpen(false)} aria-label="Close units library" />
                    <div className="dashboard-scroll relative h-full w-full max-w-[420px] overflow-y-auto border-l border-[#E5E5E7] bg-white p-6 shadow-[-20px_0_50px_rgba(0,0,0,0.1)]">
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Units Library</p>
                                <h2 className="mt-2 text-[28px] font-semibold tracking-[-0.03em] text-[#1D1D1F]">Switch active unit</h2>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsCourseLibraryOpen(false)}
                                className="rounded-full border border-[#E5E5E7] px-3 py-1.5 text-sm text-[#66666B] transition hover:bg-[#F5F5F7]"
                            >
                                Close
                            </button>
                        </div>

                        <button
                            type="button"
                            onClick={() => {
                                setIsCreateModalOpen(true)
                                setIsCourseLibraryOpen(false)
                            }}
                            className="mt-6 flex w-full items-center justify-center rounded-[22px] bg-[#1D1D1F] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#333333]"
                        >
                            Create new unit
                        </button>

                        <div className="mt-6 space-y-3">
                            {courseLibraryItems.map((course) => {
                                const selected = course._id === activeCourseId
                                return (
                                    <button
                                        key={course._id}
                                        type="button"
                                        onClick={() => {
                                            setActiveCourseId(course._id)
                                            setIsCourseLibraryOpen(false)
                                        }}
                                        className={`w-full rounded-[24px] border px-4 py-4 text-left transition ${selected ? 'border-[#1D1D1F] bg-[#F5F5F7]' : 'border-[#E5E5E7] bg-white hover:border-[#D1D1D6] hover:bg-[#FAFAFB]'}`}
                                    >
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <p className="truncate text-[15px] font-semibold tracking-[-0.01em] text-[#1D1D1F]">{getCourseTitle(course)}</p>
                                                <p className="mt-1 text-[12px] leading-5 text-[#86868B]">
                                                    {course._id === EXAMPLE_COURSE_ID ? 'Local preview unit for visual review of the redesigned dashboard.' : course.syllabus?.topic || course.originalPrompt}
                                                </p>
                                            </div>
                                            <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.18em] ${getStatusBadgeClasses(course.status)}`}>
                                                {formatCourseStatus(course.status)}
                                            </span>
                                        </div>
                                        <div className="mt-4 flex items-center justify-between text-[11px] uppercase tracking-[0.16em] text-[#86868B]">
                                            <span>{course.level}</span>
                                            <span>{formatTimelineTime(course.updatedAt)}</span>
                                        </div>
                                    </button>
                                )
                            })}

                            {!isLoadingCourses && courseLibraryItems.length === 0 && (
                                <div className="rounded-[24px] border border-dashed border-[#E5E5E7] px-4 py-8 text-center">
                                    <p className="text-sm text-[#86868B]">No courses yet. Create your first unit to populate the editor.</p>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
            {isCreateModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/28 p-6 backdrop-blur-[2px]">
                    <div className="w-full max-w-[860px] rounded-[32px] border border-[#E5E5E7] bg-white shadow-[0_30px_80px_rgba(17,17,17,0.18)]">
                        <div className="flex items-start justify-between gap-6 border-b border-[#F1F1F3] px-6 py-6">
                            <div>
                                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Create Unit</p>
                                <h2 className="mt-2 text-[30px] font-semibold tracking-[-0.03em] text-[#1D1D1F]">Generate a new didactic unit</h2>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsCreateModalOpen(false)}
                                className="rounded-full border border-[#E5E5E7] px-3 py-1.5 text-sm text-[#66666B] transition hover:bg-[#F5F5F7]"
                            >
                                Close
                            </button>
                        </div>

                        <form onSubmit={handleCreateCourse} className="space-y-5 px-6 py-6">
                            <label className="block">
                                <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Course topic</span>
                                <input
                                    type="text"
                                    value={courseForm.topic}
                                    onChange={(event) => setCourseForm((previous) => ({ ...previous, topic: event.target.value }))}
                                    placeholder="Introduction to Python programming"
                                    className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                />
                            </label>

                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                <label className="block">
                                    <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Level</span>
                                    <select
                                        value={courseForm.level}
                                        onChange={(event) => setCourseForm((previous) => ({ ...previous, level: event.target.value as CourseLevel }))}
                                        className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                    >
                                        <option value="beginner">Beginner</option>
                                        <option value="intermediate">Intermediate</option>
                                        <option value="advanced">Advanced</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Provider</span>
                                    <select
                                        value={courseForm.provider}
                                        onChange={(event) => setCourseForm((previous) => ({ ...previous, provider: event.target.value as AIProvider }))}
                                        className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                    >
                                        <option value="deepseek">DeepSeek</option>
                                        <option value="openai">OpenAI</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Content length</span>
                                    <select
                                        value={courseForm.contentLength}
                                        onChange={(event) => setCourseForm((previous) => ({ ...previous, contentLength: event.target.value as ContentLength }))}
                                        className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                    >
                                        <option value="intro">Intro</option>
                                        <option value="short">Short</option>
                                        <option value="long">Long</option>
                                        <option value="textbook">Textbook</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Language</span>
                                    <input
                                        type="text"
                                        value={courseForm.language}
                                        onChange={(event) => setCourseForm((previous) => ({ ...previous, language: event.target.value }))}
                                        className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                    />
                                </label>
                                <label className="block">
                                    <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Tone</span>
                                    <select
                                        value={courseForm.tone}
                                        onChange={(event) => setCourseForm((previous) => ({ ...previous, tone: event.target.value as Tone }))}
                                        className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                    >
                                        <option value="friendly">Friendly</option>
                                        <option value="neutral">Neutral</option>
                                        <option value="professional">Professional</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Technicality</span>
                                    <select
                                        value={courseForm.technicality}
                                        onChange={(event) => setCourseForm((previous) => ({ ...previous, technicality: event.target.value as Technicality }))}
                                        className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                    >
                                        <option value="basic">Basic</option>
                                        <option value="intermediate">Intermediate</option>
                                        <option value="technical">Technical</option>
                                    </select>
                                </label>
                                <label className="block">
                                    <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Min lessons</span>
                                    <input
                                        type="number"
                                        min={1}
                                        value={courseForm.numLessons}
                                        onChange={(event) => setCourseForm((previous) => ({ ...previous, numLessons: event.target.value }))}
                                        className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                    />
                                </label>
                                <label className="block">
                                    <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Max minutes</span>
                                    <input
                                        type="number"
                                        min={30}
                                        value={courseForm.maxMinutes}
                                        onChange={(event) => setCourseForm((previous) => ({ ...previous, maxMinutes: event.target.value }))}
                                        className="mt-3 h-[52px] w-full rounded-[18px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 text-[14px] text-[#1D1D1F] outline-none transition focus:border-[#D1D1D6] focus:bg-white"
                                    />
                                </label>
                            </div>

                            <label className="block">
                                <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-[#86868B]">Additional context</span>
                                <textarea
                                    rows={5}
                                    value={courseForm.additionalContext}
                                    onChange={(event) => setCourseForm((previous) => ({ ...previous, additionalContext: event.target.value }))}
                                    placeholder="Add classroom constraints, student profile, curriculum goals, or emphasis areas..."
                                    className="mt-3 w-full rounded-[24px] border border-[#E5E5E7] bg-[#F8F8FA] px-4 py-3 text-[14px] text-[#1D1D1F] outline-none transition placeholder:text-[#A1A1AA] focus:border-[#D1D1D6] focus:bg-white"
                                />
                            </label>

                            <div className="flex items-center justify-end gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setIsCreateModalOpen(false)}
                                    className="rounded-full border border-[#E5E5E7] px-5 py-2.5 text-sm font-semibold text-[#1D1D1F] transition hover:bg-[#F5F5F7]"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isCreatingCourse}
                                    className="rounded-full bg-[#1D1D1F] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#333333] disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                    {isCreatingCourse ? 'Creating...' : 'Create unit'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </>
    )
}

export default DashboardPage
