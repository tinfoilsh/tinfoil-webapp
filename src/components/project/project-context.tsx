'use client'

import type { PromoteProjectDocumentSource } from '@/services/harness/projects'
import type {
  CreateProjectData,
  Project,
  ProjectDocument,
  UpdateProjectData,
} from '@/types/project'
import { createContext, useContext } from 'react'

export interface LoadingProject {
  id: string
  name: string
}

export interface UploadingFile {
  id: string
  name: string
  size: number
}

export interface EnterProjectModeOptions {
  isCurrent?: () => boolean
}

export interface ProjectFileSave {
  status: 'idle' | 'loading' | 'saved' | 'failed'
  message?: string
  save: () => Promise<void>
}

export interface ProjectContextValue {
  activeProject: Project | null
  isProjectMode: boolean
  projectDocuments: ProjectDocument[]
  loading: boolean
  loadingProject: LoadingProject | null
  error: string | null
  uploadingFiles: UploadingFile[]

  enterProjectMode: (
    projectId: string,
    projectName?: string,
    options?: EnterProjectModeOptions,
  ) => Promise<boolean>
  exitProjectMode: () => void
  createProject: (data: CreateProjectData) => Promise<Project>
  updateProject: (id: string, data: UpdateProjectData) => Promise<void>
  deleteProject: (id: string) => Promise<void>
  uploadDocument: (file: File, content: string) => Promise<ProjectDocument>
  fileSave: (source: PromoteProjectDocumentSource) => ProjectFileSave
  // Replaces a document with a new version of it, read from the file.
  replaceDocument: (docId: string, file: File) => Promise<ProjectDocument>
  // The document as a file to save: the file it was uploaded as, or its text.
  downloadDocument: (document: ProjectDocument) => Promise<File>
  removeDocument: (docId: string) => Promise<void>
  refreshDocuments: () => Promise<void>
  addUploadingFile: (file: UploadingFile) => void
  removeUploadingFile: (id: string) => void
}

export const ProjectContext = createContext<ProjectContextValue | null>(null)

export function useProject(): ProjectContextValue {
  const context = useContext(ProjectContext)
  if (!context) {
    throw new Error('useProject must be used within a ProjectProvider')
  }
  return context
}

export function useOptionalProject(): ProjectContextValue | null {
  return useContext(ProjectContext)
}
