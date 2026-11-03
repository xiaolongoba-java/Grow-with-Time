import { KnowledgeRelations } from "./KnowledgeTools";
import { useEffect, useRef, useState } from "react";
import { useAppStore } from "@/store/app";
import { AppIcon } from "@/components/AppIcon";
import { PageCloseButton } from "@/components/PageCloseButton";
import type { Milestone, Project } from "@/types";
import { projectTasks as selectProjectTasks } from "@/lib/tasks";
import {
  createMilestone,
  fetchMilestones,
  toggleMilestone,
  updateMilestone,
  updateProject,
} from "@/lib/db";

export function ProjectsView() {
  const searchTarget=useAppStore((s)=>s.searchTarget);
  useEffect(()=>{if(searchTarget?.kind!=="project")return;requestAnimationFrame(()=>document.getElementById("project-"+searchTarget.id)?.scrollIntoView({block:"center",behavior:"smooth"}));useAppStore.getState().clearSearchTarget();},[searchTarget]);
  const projects = useAppStore((state) => state.projects);
  const templates = useAppStore((state) => state.taskTemplates);
  const tasks = useAppStore((state) => state.tasks);
  const addProject = useAppStore((state) => state.addProject);
  const archiveProject = useAppStore((state) => state.archiveProject);
  const useTemplate = useAppStore((state) => state.useTemplate);
  const removeTemplate = useAppStore((state) => state.removeTemplate);
  const selectTask = useAppStore((state) => state.selectTask);
  const [name, setName] = useState("");
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("#7D9BE8");
  const [editGoal, setEditGoal] = useState("");
  const [editCriteria, setEditCriteria] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [addingMilestoneFor, setAddingMilestoneFor] = useState<string | null>(
    null,
  );
  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [savingMilestone, setSavingMilestone] = useState(false);
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);
  const [editMilestoneTitle, setEditMilestoneTitle] = useState("");
  const [editMilestoneDate, setEditMilestoneDate] = useState("");
  const milestoneInputRef = useRef<HTMLInputElement>(null);
  const refreshMilestones = async () => setMilestones(await fetchMilestones());

  const beginAddMilestone = (projectId: string) => {
    setAddingMilestoneFor(projectId);
    setMilestoneTitle("");
  };

  const cancelAddMilestone = () => {
    if (savingMilestone) return;
    setAddingMilestoneFor(null);
    setMilestoneTitle("");
  };

  const submitMilestone = async (projectId: string) => {
    const title = milestoneTitle.trim();
    if (!title || savingMilestone) return;
    setSavingMilestone(true);
    try {
      await createMilestone(projectId, title);
      await refreshMilestones();
      setMilestoneTitle("");
      milestoneInputRef.current?.focus();
    } catch {
      useAppStore.getState().setToast("添加里程碑失败");
    } finally {
      setSavingMilestone(false);
    }
  };

  const beginEditMilestone = (item: Milestone) => {
    setEditingMilestoneId(item.id);
    setEditMilestoneTitle(item.title);
    setEditMilestoneDate(item.due_date ?? "");
  };

  const submitMilestoneEdit = async (item: Milestone) => {
    const title = editMilestoneTitle.trim();
    if (!title || savingMilestone) return;
    setSavingMilestone(true);
    try {
      await updateMilestone(item.id, { title, due_date: editMilestoneDate || null });
      await refreshMilestones();
      setEditingMilestoneId(null);
      useAppStore.getState().setToast("里程碑已更新");
    } catch {
      useAppStore.getState().setToast("更新里程碑失败");
    } finally {
      setSavingMilestone(false);
    }
  };
  const createProject = async () => {
    const projectName = name.trim();
    if (!projectName) {
      nameInputRef.current?.focus();
      useAppStore.getState().setToast("请先输入项目名称");
      return;
    }
    await addProject(projectName);
    setName("");
    nameInputRef.current?.focus();
  };

  useEffect(() => {
    void refreshMilestones();
  }, []);

  const beginEditProject = (project: Project) => {
    setEditingProject(project);
    setEditName(project.name);
    setEditColor(project.color);
    setEditGoal(project.goal ?? "");
    setEditCriteria(project.success_criteria ?? "");
    setEditDueDate(project.due_date ?? "");
  };

  const saveProject = async () => {
    if (!editingProject || !editName.trim()) {
      useAppStore.getState().setToast("项目名称不能为空");
      return;
    }
    await updateProject(editingProject.id, {
      name: editName.trim(),
      color: editColor,
      goal: editGoal.trim(),
      success_criteria: editCriteria.trim(),
      due_date: editDueDate || null,
    });
    await useAppStore.getState().refreshAll();
    setEditingProject(null);
    useAppStore.getState().setToast("项目已更新");
  };

  return (
    <main className="main-workspace projects-view">
      <div className="workspace-top">
        <div>
          <h2>项目与模板</h2>
          <p className="workspace-subtitle">组织长期事项，复用常见任务结构</p>
        </div>
        <PageCloseButton />
      </div>

      <div className="projects-scroll">
        <section>
          <div className="section-title-row">
            <h3>项目</h3>
            <div className="inline-create">
              <input
                ref={nameInputRef}
                className="field"
                value={name}
                placeholder="新项目名称"
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || !name.trim()) return;
                  void createProject();
                }}
              />
              <button
                type="button"
                className="btn-primary"
                onClick={() => void createProject()}
              >
                创建
              </button>
            </div>
          </div>

          <div className="project-grid">
            {projects.map((project) => {
              const projectTasks = selectProjectTasks(tasks, project.id);
              const done = projectTasks.filter(
                (task) => task.status === "completed",
              ).length;
              const progress = projectTasks.length
                ? Math.round((done / projectTasks.length) * 100)
                : 0;
              return (
                <article key={project.id} id={"project-"+project.id} className="project-card">
                  <div className="project-card-head">
                    <span style={{ background: project.color }} />
                    <strong>{project.name}</strong>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => beginEditProject(project)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => void archiveProject(project.id)}
                    >
                      归档
                    </button>
                  </div>
                  <p>{projectTasks.length} 项任务 · 已完成 {done}</p>
                  {project.goal ? (
                    <p className="project-goal">{project.goal}</p>
                  ) : (
                    <button
                      type="button"
                      className="project-inline-action"
                      onClick={() => {
                        const goal = window.prompt("项目成果");
                        if (goal?.trim()) {
                          void updateProject(project.id, {
                            goal: goal.trim(),
                          }).then(() => useAppStore.getState().refreshAll());
                        }
                      }}
                    >
                      ＋ 添加项目成果
                    </button>
                  )}
                  <div className="progress-bar">
                    <span style={{ width: `${progress}%` }} />
                  </div>
                  <div className="project-task-links">
                    {projectTasks.slice(0, 4).map((task) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => selectTask(task.id)}
                      >
                        {task.status === "completed" ? "✓" : "○"} {task.title}
                      </button>
                    ))}
                  </div>
                  <details className="project-note-links"><summary>关联笔记与图表</summary><KnowledgeRelations kind="project" id={project.id}/></details><div className="milestone-list">
                    {milestones
                      .filter((item) => item.project_id === project.id)
                      .map((item) => (
                        editingMilestoneId === item.id ? <form key={item.id} className="milestone-edit" onSubmit={(event) => { event.preventDefault(); void submitMilestoneEdit(item); }}><input className="field" autoFocus value={editMilestoneTitle} onChange={(event) => setEditMilestoneTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setEditingMilestoneId(null); }} aria-label="里程碑名称" /><input className="field" type="date" value={editMilestoneDate} onChange={(event) => setEditMilestoneDate(event.target.value)} aria-label="里程碑日期" /><div><button type="button" className="btn-ghost" disabled={savingMilestone} onClick={() => setEditingMilestoneId(null)}>取消</button><button type="submit" className="btn-primary" disabled={savingMilestone || !editMilestoneTitle.trim()}>保存</button></div></form> : <div className="milestone-item" key={item.id}><label><input type="checkbox" checked={Boolean(item.completed)} onChange={(event) => void toggleMilestone(item.id, event.target.checked).then(refreshMilestones)} /><span>{item.title}</span>{item.due_date ? <small>{item.due_date}</small> : null}</label><button type="button" className="milestone-edit-trigger" title="编辑里程碑" aria-label={`编辑里程碑 ${item.title}`} onClick={() => beginEditMilestone(item)}><AppIcon name="edit" size={14} /></button></div>
                      ))}
                    {addingMilestoneFor === project.id ? (
                      <form
                        className="milestone-compose"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void submitMilestone(project.id);
                        }}
                      >
                        <input
                          ref={milestoneInputRef}
                          className="field"
                          value={milestoneTitle}
                          placeholder="里程碑名称"
                          autoFocus
                          disabled={savingMilestone}
                          onChange={(event) =>
                            setMilestoneTitle(event.target.value)
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Escape") {
                              event.preventDefault();
                              cancelAddMilestone();
                            }
                          }}
                        />
                        <button
                          type="submit"
                          className="btn-primary"
                          disabled={savingMilestone || !milestoneTitle.trim()}
                        >
                          添加
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="project-inline-action"
                        onClick={() => beginAddMilestone(project.id)}
                      >
                        ＋ 添加里程碑
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
            {!projects.length ? (
              <div className="scope-empty">创建第一个项目来组织相关任务。</div>
            ) : null}
          </div>
        </section>

        <section>
          <div className="section-title-row">
            <h3>任务模板</h3>
            <span>可在任务详情中保存当前任务为模板</span>
          </div>
          <div className="template-grid">
            {templates.map((template) => (
              <article key={template.id} className="template-card">
                <strong>{template.name}</strong>
                <div>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void useTemplate(template.id)}
                  >
                    使用模板
                  </button>
                  <button
                    type="button"
                    className="btn-ghost danger"
                    onClick={() => void removeTemplate(template.id)}
                  >
                    删除
                  </button>
                </div>
              </article>
            ))}
            {!templates.length ? (
              <div className="scope-empty">还没有保存的任务模板。</div>
            ) : null}
          </div>
        </section>
      </div>

      {editingProject ? (
        <div className="modal-backdrop" onMouseDown={() => setEditingProject(null)}>
          <form
            className="project-edit-modal"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              void saveProject();
            }}
          >
            <div className="modal-head">
              <div>
                <span>项目设置</span>
                <h3>编辑项目</h3>
              </div>
              <button type="button" onClick={() => setEditingProject(null)}>×</button>
            </div>
            <label>
              项目名称
              <input autoFocus value={editName} onChange={(event) => setEditName(event.target.value)} />
            </label>
            <label>
              项目标识色
              <div className="project-color-field">
                <input type="color" value={editColor} onChange={(event) => setEditColor(event.target.value)} />
                <span>{editColor.toUpperCase()}</span>
              </div>
            </label>
            <label>
              项目成果
              <textarea value={editGoal} placeholder="这个项目最终要交付什么成果？" onChange={(event) => setEditGoal(event.target.value)} />
            </label>
            <label>
              成功标准
              <textarea value={editCriteria} placeholder="满足哪些条件代表项目完成？" onChange={(event) => setEditCriteria(event.target.value)} />
            </label>
            <label>
              截止日期
              <input type="date" value={editDueDate} onChange={(event) => setEditDueDate(event.target.value)} />
            </label>
            <div className="project-edit-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditingProject(null)}>取消</button>
              <button type="submit" className="btn-primary">保存修改</button>
            </div>
          </form>
        </div>
      ) : null}
    </main>
  );
}
