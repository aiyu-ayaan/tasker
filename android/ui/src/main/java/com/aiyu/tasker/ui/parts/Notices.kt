package com.aiyu.tasker.ui.parts

import android.content.res.Resources
import com.aiyu.tasker.engine.store.Notice
import com.aiyu.tasker.ui.R
import java.util.IllegalFormatException

/** The words for a message of the engine. */
fun Resources.notice(n: Notice): String {
    val (id, plural) = words(n.text)
    // A missing argument must not bring the app down over a short message.
    return try {
        if (plural) {
            val count = n.args.firstNotNullOfOrNull { it as? Int } ?: 1
            getQuantityString(id, count, count)
        } else getString(id, *n.args.map { word(it) }.toTypedArray())
    } catch (_: IllegalFormatException) {
        if (plural) getQuantityText(id, 1).toString() else getString(id)
    }
}

private fun Resources.word(arg: Any): Any = when (arg) {
    "" -> getString(R.string.untitled)
    is Notice.Text -> getString(words(arg).first)
    else -> arg
}

/** To true: a plural. */
private fun words(text: Notice.Text): Pair<Int, Boolean> = when (text) {
    Notice.Text.Failed -> R.string.notice_failed to false
    Notice.Text.NoConnection -> R.string.notice_no_connection to false
    Notice.Text.Waiting -> R.string.notice_waiting to false
    Notice.Text.TakenBack -> R.string.notice_taken_back to false
    Notice.Text.TakenBackMany -> R.string.notice_taken_back_many to false
    Notice.Text.Decided -> R.string.notice_decided to false
    Notice.Text.NothingToUndo -> R.string.notice_nothing_to_undo to false
    Notice.Text.Undone -> R.string.notice_undone to false
    Notice.Text.UndoStale -> R.string.notice_undo_stale to false
    Notice.Text.Stale -> R.string.notice_stale to false
    Notice.Text.StaleReloaded -> R.string.notice_stale_reloaded to false
    Notice.Text.SameElsewhere -> R.string.notice_same_elsewhere to false
    Notice.Text.ProjectCreated -> R.string.notice_project_created to false
    Notice.Text.ProjectRenamed -> R.string.notice_project_renamed to false
    Notice.Text.LastProject -> R.string.notice_last_project to false
    Notice.Text.ProjectTrashed -> R.string.notice_project_trashed to false
    Notice.Text.ProjectDestroyed -> R.string.notice_project_destroyed to false
    Notice.Text.TaskCreated -> R.string.notice_task_created to false
    Notice.Text.SubtasksCreated -> R.plurals.notice_subtasks_created to true
    Notice.Text.Moved -> R.string.notice_moved to false
    Notice.Text.MovedTo -> R.string.notice_moved_to to false
    Notice.Text.NowUnsorted -> R.string.notice_now_unsorted to false
    Notice.Text.NoTaskAbove -> R.string.notice_no_task_above to false
    Notice.Text.AlreadyTop -> R.string.notice_already_top to false
    Notice.Text.AlreadyUnsorted -> R.string.notice_already_unsorted to false
    Notice.Text.OtherProject -> R.string.notice_other_project to false
    Notice.Text.Archived -> R.string.notice_archived to false
    Notice.Text.ArchivedMany -> R.plurals.notice_archived_many to true
    Notice.Text.NothingToArchive -> R.string.notice_nothing_to_archive to false
    Notice.Text.Restored -> R.string.notice_restored to false
    Notice.Text.Duplicated -> R.string.notice_duplicated to false
    Notice.Text.NowMilestone -> R.string.notice_now_milestone to false
    Notice.Text.NowTask -> R.string.notice_now_task to false
    Notice.Text.ReleaseCreated -> R.string.notice_release_created to false
    Notice.Text.MilestoneOpen -> R.string.notice_milestone_open to false
    Notice.Text.MilestoneProgress -> R.string.notice_milestone_progress to false
    Notice.Text.MilestoneDone -> R.string.notice_milestone_done to false
    Notice.Text.Trashed -> R.string.notice_trashed to false
    Notice.Text.TrashedMany -> R.plurals.notice_trashed_many to true
    Notice.Text.TrashedMilestone -> R.string.notice_trashed_milestone to false
    Notice.Text.TrashedRelease -> R.string.notice_trashed_release to false
    Notice.Text.GroupDeleted -> R.string.notice_group_deleted to false
    Notice.Text.Destroyed -> R.string.notice_destroyed to false
    Notice.Text.DestroyedMany -> R.plurals.notice_destroyed_many to true
    Notice.Text.TrashRestored -> R.string.notice_trash_restored to false
    Notice.Text.BulkStatus -> R.string.notice_bulk_status to false
    Notice.Text.BulkPrio -> R.string.notice_bulk_prio to false
    Notice.Text.BulkMark -> R.string.notice_bulk_mark to false
    Notice.Text.BulkMarkRemoved -> R.string.notice_bulk_mark_removed to false
    Notice.Text.BulkTagAdded -> R.string.notice_bulk_tag_added to false
    Notice.Text.BulkTagRemoved -> R.string.notice_bulk_tag_removed to false
    Notice.Text.Grouped -> R.plurals.notice_grouped to true
    Notice.Text.TasksSelected -> R.plurals.notice_tasks_selected to true
    Notice.Text.DependencySet -> R.string.notice_dependency_set to false
    Notice.Text.DependencyRemoved -> R.string.notice_dependency_removed to false
    Notice.Text.OutOfRelease -> R.string.notice_out_of_release to false
    Notice.Text.ImageAdded -> R.string.notice_image_added to false
    Notice.Text.ImagesTrashed -> R.plurals.notice_images_trashed to true
    Notice.Text.ImagesRestored -> R.plurals.notice_images_restored to true
    Notice.Text.ImagesDestroyed -> R.plurals.notice_images_destroyed to true
    Notice.Text.FolderCreated -> R.string.notice_folder_created to false
    Notice.Text.FolderDeleted -> R.string.notice_folder_deleted to false
    Notice.Text.ImagesMoved -> R.plurals.notice_images_moved to true
    Notice.Text.ImagesCopied -> R.plurals.notice_images_copied to true
    Notice.Text.CoverSet -> R.string.notice_cover_set to false
    Notice.Text.CoverRemoved -> R.string.notice_cover_removed to false
    Notice.Text.SectionsCreated -> R.plurals.notice_sections_created to true
    Notice.Text.SectionMoved -> R.string.notice_section_moved to false
    Notice.Text.TermAdded -> R.string.notice_term_added to false
    Notice.Text.TermExists -> R.string.notice_term_exists to false
    Notice.Text.DrawingDeleted -> R.string.notice_drawing_deleted to false
    Notice.Text.GodotSent -> R.string.notice_godot_sent to false
    Notice.Text.Left -> R.string.notice_left to false
    Notice.Text.SettingsFailed -> R.string.notice_settings_failed to false
    Notice.Text.AccountConnected -> R.string.notice_account_connected to false
    Notice.Text.AgentAsks -> R.string.notice_agent_asks to false
}
