using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>The exercises a workout was made lighter for. Null for the workouts saved before the app sent them.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261231170000_LighterLifts")]
    public partial class LighterLifts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string[]>(
                name: "lighter_lifts",
                table: "workout_sessions",
                type: "text[]",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "lighter_lifts", table: "workout_sessions");
        }
    }
}
