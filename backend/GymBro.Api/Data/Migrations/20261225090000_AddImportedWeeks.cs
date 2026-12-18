using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// Imported Cardio plans keep their weeks (docs/training.md, Importing a plan, step C3c): the weeks as written and
    /// the brisk walk before every run.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261225090000_AddImportedWeeks")]
    public partial class AddImportedWeeks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "weeks",
                table: "imported_plans",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "warm_up",
                table: "imported_plans",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "weeks", table: "imported_plans");
            migrationBuilder.DropColumn(name: "warm_up", table: "imported_plans");
        }
    }
}
