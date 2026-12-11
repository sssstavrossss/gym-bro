using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Plans as a record (docs/training.md, Plan history): a plan has a kind, a status and an end, so an ended one is
    /// kept and one is active per kind; every change adds a version; events; and each workout keeps the plan, version,
    /// block and week it was done in. Backfills version 1 from each plan as it is, and stamps the workouts done from
    /// its current workouts (block and week without an early lighter week).
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261216090000_AddPlanRecord")]
    public partial class AddPlanRecord : Migration
    {
        /// <summary>Version 1 from each plan as it is. Keys match PlanContent as the API writes it (tested).</summary>
        public const string VersionsSql = """
            INSERT INTO training_plan_versions (id, plan_id, user_id, number, from_date, from_position, reason, workout_id, content, created_at)
            SELECT gen_random_uuid(), p.id, p.user_id, 1, p.start_date, 0, 'started', NULL,
                jsonb_build_object(
                    'format', 1, 'name', p.name, 'log', p.log, 'goal', p.goal, 'weekdays', to_jsonb(p.weekdays),
                    'minutes', p.minutes, 'experience', p.experience, 'equipment', to_jsonb(p.equipment),
                    'goEasy', to_jsonb(p.go_easy), 'easeIn', p.ease_in, 'split', p.split, 'warmUp', p.warm_up,
                    'coolDown', p.cool_down, 'blockWeeks', p.block_weeks, 'lighterWeek', p.lighter_week,
                    'workouts', COALESCE(p.workouts, '[]'::jsonb)),
                p.updated_at
            FROM training_plans p
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_training_plans_user_id",
                table: "training_plans");

            migrationBuilder.AddColumn<int>(
                name: "plan_block",
                table: "workout_sessions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "plan_id",
                table: "workout_sessions",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "plan_version",
                table: "workout_sessions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "plan_week",
                table: "workout_sessions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "end_reason",
                table: "training_plans",
                type: "character varying(16)",
                maxLength: 16,
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "ended_on",
                table: "training_plans",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "kind",
                table: "training_plans",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "gym");

            migrationBuilder.AddColumn<string>(
                name: "log",
                table: "training_plans",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "sets");

            migrationBuilder.AddColumn<string>(
                name: "name",
                table: "training_plans",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "source",
                table: "training_plans",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "built");

            migrationBuilder.AddColumn<Guid>(
                name: "source_plan_id",
                table: "training_plans",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "status",
                table: "training_plans",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "active");

            migrationBuilder.CreateTable(
                name: "training_plan_events",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    plan_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    on_date = table.Column<DateOnly>(type: "date", nullable: false),
                    position = table.Column<int>(type: "integer", nullable: true),
                    detail = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_training_plan_events", x => x.id);
                    table.ForeignKey(
                        name: "FK_training_plan_events_training_plans_plan_id",
                        column: x => x.plan_id,
                        principalTable: "training_plans",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "training_plan_versions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    plan_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    number = table.Column<int>(type: "integer", nullable: false),
                    from_date = table.Column<DateOnly>(type: "date", nullable: false),
                    from_position = table.Column<int>(type: "integer", nullable: false),
                    reason = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    workout_id = table.Column<Guid>(type: "uuid", nullable: true),
                    content = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_training_plan_versions", x => x.id);
                    table.ForeignKey(
                        name: "FK_training_plan_versions_training_plans_plan_id",
                        column: x => x.plan_id,
                        principalTable: "training_plans",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.Sql("UPDATE training_plans SET kind = 'hybrid' WHERE split = 'hyrox';");
            migrationBuilder.Sql("UPDATE training_plans SET source = 'own' WHERE split = 'custom';");
            migrationBuilder.Sql(VersionsSql + ";");
            migrationBuilder.Sql("""
                UPDATE workout_sessions s
                SET plan_id = p.id,
                    plan_version = 1,
                    plan_block = (s.sequence_position / GREATEST(cardinality(p.weekdays), 1)) / GREATEST(p.block_weeks, 1) + 1,
                    plan_week = (s.sequence_position / GREATEST(cardinality(p.weekdays), 1)) % GREATEST(p.block_weeks, 1) + 1
                FROM training_plans p
                WHERE s.user_id = p.user_id
                    AND s.plan_workout_id IS NOT NULL
                    AND s.sequence_position IS NOT NULL
                    AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p.workouts, '[]'::jsonb)) w WHERE w ->> 'id' = s.plan_workout_id::text);
                """);

            migrationBuilder.CreateIndex(
                name: "IX_workout_sessions_plan_id",
                table: "workout_sessions",
                column: "plan_id");

            migrationBuilder.CreateIndex(
                name: "IX_training_plans_user_id_kind",
                table: "training_plans",
                columns: new[] { "user_id", "kind" },
                unique: true,
                filter: "status = 'active'");

            migrationBuilder.CreateIndex(
                name: "IX_training_plans_user_id_status",
                table: "training_plans",
                columns: new[] { "user_id", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_training_plan_events_plan_id_on_date",
                table: "training_plan_events",
                columns: new[] { "plan_id", "on_date" });

            migrationBuilder.CreateIndex(
                name: "IX_training_plan_events_user_id",
                table: "training_plan_events",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "IX_training_plan_versions_plan_id_number",
                table: "training_plan_versions",
                columns: new[] { "plan_id", "number" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_training_plan_versions_user_id",
                table: "training_plan_versions",
                column: "user_id");

            migrationBuilder.AddForeignKey(
                name: "FK_workout_sessions_training_plans_plan_id",
                table: "workout_sessions",
                column: "plan_id",
                principalTable: "training_plans",
                principalColumn: "id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Back to one plan per person: only the active one stays.
            migrationBuilder.Sql("DELETE FROM training_plans WHERE status <> 'active';");

            migrationBuilder.DropForeignKey(
                name: "FK_workout_sessions_training_plans_plan_id",
                table: "workout_sessions");

            migrationBuilder.DropTable(
                name: "training_plan_events");

            migrationBuilder.DropTable(
                name: "training_plan_versions");

            migrationBuilder.DropIndex(
                name: "IX_workout_sessions_plan_id",
                table: "workout_sessions");

            migrationBuilder.DropIndex(
                name: "IX_training_plans_user_id_kind",
                table: "training_plans");

            migrationBuilder.DropIndex(
                name: "IX_training_plans_user_id_status",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "plan_block",
                table: "workout_sessions");

            migrationBuilder.DropColumn(
                name: "plan_id",
                table: "workout_sessions");

            migrationBuilder.DropColumn(
                name: "plan_version",
                table: "workout_sessions");

            migrationBuilder.DropColumn(
                name: "plan_week",
                table: "workout_sessions");

            migrationBuilder.DropColumn(
                name: "end_reason",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "ended_on",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "kind",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "log",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "name",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "source",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "source_plan_id",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "status",
                table: "training_plans");

            migrationBuilder.CreateIndex(
                name: "IX_training_plans_user_id",
                table: "training_plans",
                column: "user_id",
                unique: true);
        }
    }
}
