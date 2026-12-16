using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// The plan library (docs/training.md, The plan library): a plan picked from it keeps the library plan's id.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261220090000_AddPlanLibrary")]
    public partial class AddPlanLibrary : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "library_id",
                table: "training_plans",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "library_id",
                table: "training_plans");
        }
    }
}
