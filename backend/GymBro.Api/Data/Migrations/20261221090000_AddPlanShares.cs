using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Share links (docs/training.md, Sharing a plan): a plan's links, one live at a time, and the link a plan was
    /// started from.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261221090000_AddPlanShares")]
    public partial class AddPlanShares : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "share_id",
                table: "training_plans",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "plan_shares",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    token = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    plan_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    stopped_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_plan_shares", x => x.id);
                    table.ForeignKey(
                        name: "FK_plan_shares_training_plans_plan_id",
                        column: x => x.plan_id,
                        principalTable: "training_plans",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_training_plans_share_id",
                table: "training_plans",
                column: "share_id");

            migrationBuilder.CreateIndex(
                name: "IX_plan_shares_plan_id",
                table: "plan_shares",
                column: "plan_id",
                unique: true,
                filter: "stopped_at IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_plan_shares_token",
                table: "plan_shares",
                column: "token",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_plan_shares_user_id",
                table: "plan_shares",
                column: "user_id");

            migrationBuilder.AddForeignKey(
                name: "FK_training_plans_plan_shares_share_id",
                table: "training_plans",
                column: "share_id",
                principalTable: "plan_shares",
                principalColumn: "id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_training_plans_plan_shares_share_id",
                table: "training_plans");

            migrationBuilder.DropTable(
                name: "plan_shares");

            migrationBuilder.DropIndex(
                name: "IX_training_plans_share_id",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "share_id",
                table: "training_plans");
        }
    }
}
