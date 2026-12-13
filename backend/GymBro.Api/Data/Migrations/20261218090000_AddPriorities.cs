using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace GymBro.Api.Data.Migrations
{
    /// <summary>
    /// What a plan grows first (docs/training.md, Plans that grow): the plan's priorities, and Your training's for the
    /// next plan. Every plan so far is Balanced (empty), and Your training's stays null until saved.
    /// </summary>
    [DbContext(typeof(AppDbContext))]
    [Migration("20261218090000_AddPriorities")]
    public partial class AddPriorities : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string[]>(
                name: "priorities",
                table: "training_plans",
                type: "text[]",
                nullable: false,
                defaultValue: new string[0]);

            migrationBuilder.AddColumn<string[]>(
                name: "training_priorities",
                table: "profiles",
                type: "text[]",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "priorities",
                table: "training_plans");

            migrationBuilder.DropColumn(
                name: "training_priorities",
                table: "profiles");
        }
    }
}
