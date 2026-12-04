using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>Additive. The rest set by hand for each exercise, "exercise-id=seconds"; null when none.</summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261211090000_AddExerciseRests")]
    public partial class AddExerciseRests : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string[]>(name: "exercise_rests", table: "profiles", type: "text[]", nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "exercise_rests", table: "profiles");
        }
    }
}
