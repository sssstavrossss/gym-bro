using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Imported plans (docs/training.md, Importing a plan): plans read from text, photos or a PDF, made from your
    /// workouts or saved from a link, and the imported plan a plan was started from.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261222090000_AddImportedPlans")]
    public partial class AddImportedPlans : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "imported_id",
                table: "training_plans",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "imported_plans",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    source = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    photos = table.Column<int>(type: "integer", nullable: true),
                    weekdays = table.Column<int[]>(type: "integer[]", nullable: false),
                    workouts = table.Column<string>(type: "jsonb", nullable: false),
                    not_kept = table.Column<string>(type: "jsonb", nullable: false),
                    share_id = table.Column<Guid>(type: "uuid", nullable: true),
                    library_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    goal = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    priorities = table.Column<string[]>(type: "text[]", nullable: false),
                    lighter_week = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_imported_plans", x => x.id);
                    table.ForeignKey(
                        name: "FK_imported_plans_plan_shares_share_id",
                        column: x => x.share_id,
                        principalTable: "plan_shares",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_imported_plans_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "object_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_training_plans_imported_id",
                table: "training_plans",
                column: "imported_id");

            migrationBuilder.CreateIndex(
                name: "IX_imported_plans_share_id",
                table: "imported_plans",
                column: "share_id");

            migrationBuilder.CreateIndex(
                name: "IX_imported_plans_user_id_kind",
                table: "imported_plans",
                columns: new[] { "user_id", "kind" });

            migrationBuilder.AddForeignKey(
                name: "FK_training_plans_imported_plans_imported_id",
                table: "training_plans",
                column: "imported_id",
                principalTable: "imported_plans",
                principalColumn: "id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_training_plans_imported_plans_imported_id",
                table: "training_plans");

            migrationBuilder.DropTable(
                name: "imported_plans");

            migrationBuilder.DropIndex(
                name: "IX_training_plans_imported_id",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "imported_id",
                table: "training_plans");
        }
    }
}
