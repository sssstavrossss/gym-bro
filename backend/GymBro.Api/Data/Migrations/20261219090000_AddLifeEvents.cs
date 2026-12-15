using System;
using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Life events (docs/training.md, Life events): Away, Not 100%, Sore or hurt and Busy, above the plans, and Your
    /// training's Growth follows your diet switch (null is on).
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261219090000_AddLifeEvents")]
    public partial class AddLifeEvents : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "training_follow_diet",
                table: "profiles",
                type: "boolean",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "life_events",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    kind = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    from_date = table.Column<DateOnly>(type: "date", nullable: false),
                    to_date = table.Column<DateOnly>(type: "date", nullable: false),
                    mode = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    equipment = table.Column<string[]>(type: "text[]", nullable: false),
                    minutes = table.Column<int>(type: "integer", nullable: true),
                    joints = table.Column<string[]>(type: "text[]", nullable: false),
                    plan_days = table.Column<string[]>(type: "text[]", nullable: false),
                    answer = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    note = table.Column<string>(type: "character varying(280)", maxLength: 280, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_life_events", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_life_events_user_id_from_date",
                table: "life_events",
                columns: new[] { "user_id", "from_date" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "life_events");

            migrationBuilder.DropColumn(
                name: "training_follow_diet",
                table: "profiles");
        }
    }
}
