using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// How a workout felt (1 easy, 5 steady, 10 hard) and, for one done outside every plan, the answer to "Count it
    /// for a plan?" (extra or none). Both null on every workout so far (docs/training.md, Logging and links).
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261217090000_AddWorkoutEffort")]
    public partial class AddWorkoutEffort : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<short>(
                name: "effort",
                table: "workout_sessions",
                type: "smallint",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "plan_link",
                table: "workout_sessions",
                type: "character varying(8)",
                maxLength: 8,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "effort",
                table: "workout_sessions");

            migrationBuilder.DropColumn(
                name: "plan_link",
                table: "workout_sessions");
        }
    }
}
